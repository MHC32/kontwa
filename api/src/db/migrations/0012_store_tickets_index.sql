-- The back-office reads a store's tickets by time: the list, its pages and the dashboard periods.
CREATE INDEX tickets_store_created_idx ON tickets (store_id, created_at DESC, id DESC);
