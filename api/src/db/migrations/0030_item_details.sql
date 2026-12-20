-- What the seller reads out when asked, and the colour of the tile of an item without a photo.
ALTER TABLE products
  ADD COLUMN description text,
  ADD COLUMN color       text CHECK (color ~ '^#[0-9a-f]{6}$');
