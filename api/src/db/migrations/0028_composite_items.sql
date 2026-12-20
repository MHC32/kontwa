-- A gift basket, a plate of the day: an item made of other items. It has no stock of its own (track_stock is false);
-- selling one takes its components off the shelf.
CREATE TABLE product_components (
  product_id   integer NOT NULL REFERENCES products(id),
  component_id integer NOT NULL REFERENCES products(id),
  quantity     numeric(12, 3) NOT NULL CHECK (quantity > 0), -- in one unit of the item; kilos for a weighed component
  PRIMARY KEY (product_id, component_id),
  CHECK (product_id <> component_id)
);
CREATE INDEX product_components_component_idx ON product_components (component_id);

-- A line gets a name of its own, so that what was sold in it can point to it.
ALTER TABLE ticket_items DROP CONSTRAINT ticket_items_pkey;
ALTER TABLE ticket_items
  ADD COLUMN id serial PRIMARY KEY,
  ADD CONSTRAINT ticket_items_ticket_product_key UNIQUE (ticket_id, product_id);

-- The recipe as it was at the sale: a cancel or a refund gives back what really left, whatever the recipe has become.
CREATE TABLE ticket_item_components (
  line_id      integer NOT NULL REFERENCES ticket_items(id) ON DELETE CASCADE,
  component_id integer NOT NULL REFERENCES products(id),
  quantity     numeric(12, 3) NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (line_id, component_id)
);
CREATE INDEX ticket_item_components_component_idx ON ticket_item_components (component_id);
