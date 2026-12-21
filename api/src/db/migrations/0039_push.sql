-- Phones and browsers that asked for the notifications of a shop, and what has already left.
CREATE TABLE push_tokens (
  token       text PRIMARY KEY CHECK (length(token) BETWEEN 20 AND 4096), -- one owner at a time: the last who opened the till there
  employee_id int NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  store_id    int REFERENCES stores(id) ON DELETE CASCADE, -- a till's shop; NULL from the back-office: every shop they work in
  device_id   int REFERENCES devices(id) ON DELETE CASCADE,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_tokens_employee_idx ON push_tokens (employee_id);

-- Claimed before it is sent: two servers never send the same one twice.
ALTER TABLE notifications ADD COLUMN pushed_at timestamptz;
UPDATE notifications SET pushed_at = created_at;
CREATE INDEX notifications_to_push_idx ON notifications (id) WHERE pushed_at IS NULL;
