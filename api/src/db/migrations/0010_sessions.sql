-- Back-office sessions. The cookie holds a random token; only its SHA-256 is stored,
-- so a copy of this table cannot be replayed. Logging out or expiring deletes the row.
CREATE TABLE sessions (
  token_hash  text PRIMARY KEY,
  employee_id integer NOT NULL REFERENCES employees(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);
CREATE INDEX sessions_employee_idx ON sessions (employee_id);
