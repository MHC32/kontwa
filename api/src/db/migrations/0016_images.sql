-- Item photos and store logos, kept with the rest of the data: one backup, no disk to mount on the host.
-- ponytail: fine for a few thousand small images; move them to object storage when the database gets heavy.
CREATE TABLE images (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id   integer NOT NULL REFERENCES stores(id),
  type       text NOT NULL CHECK (type IN ('image/png', 'image/jpeg', 'image/webp')),
  data       bytea NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 2097152),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE products ADD COLUMN photo_id uuid REFERENCES images(id);
ALTER TABLE stores ADD COLUMN logo_id uuid REFERENCES images(id);
