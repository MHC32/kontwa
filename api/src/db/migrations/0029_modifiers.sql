-- What a customer adds to an item or chooses about it: extra cheese, no sugar, well done.
CREATE TABLE modifier_groups (
  id          serial PRIMARY KEY,
  business_id integer NOT NULL REFERENCES businesses(id),
  name        text NOT NULL,
  required    boolean NOT NULL DEFAULT false, -- the till asks before adding the item
  multiple    boolean NOT NULL DEFAULT true   -- several choices at once, or only one
);
CREATE UNIQUE INDEX modifier_groups_name_key ON modifier_groups (business_id, lower(name));

CREATE TABLE modifier_options (
  id          serial PRIMARY KEY,
  group_id    integer NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  name        text NOT NULL,
  price_cents integer NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  position    integer NOT NULL
);
CREATE INDEX modifier_options_group_idx ON modifier_options (group_id);

CREATE TABLE product_modifiers (
  product_id integer NOT NULL REFERENCES products(id),
  group_id   integer NOT NULL REFERENCES modifier_groups(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, group_id)
);
CREATE INDEX product_modifiers_group_idx ON product_modifiers (group_id);

-- Copied on the line, like its name and its price: the receipt stays right when the option changes or goes away.
CREATE TABLE ticket_item_options (
  id          serial PRIMARY KEY,
  line_id     integer NOT NULL REFERENCES ticket_items(id) ON DELETE CASCADE,
  option_id   integer REFERENCES modifier_options(id) ON DELETE SET NULL,
  group_name  text NOT NULL,
  name        text NOT NULL,
  price_cents integer NOT NULL -- already inside the line's unit price
);
CREATE INDEX ticket_item_options_line_idx ON ticket_item_options (line_id);
CREATE INDEX ticket_item_options_option_idx ON ticket_item_options (option_id);

-- The same item can now stand on two lines, one with cheese and one without: a refund says which line it pays back.
ALTER TABLE ticket_items
  DROP CONSTRAINT ticket_items_ticket_product_key,
  ADD COLUMN sale_line_id integer REFERENCES ticket_items(id);
UPDATE ticket_items ri SET sale_line_id = si.id FROM tickets r, ticket_items si
WHERE r.id = ri.ticket_id AND r.kind = 'refund' AND si.ticket_id = r.refund_of AND si.product_id = ri.product_id;
CREATE INDEX ticket_items_ticket_idx ON ticket_items (ticket_id);
CREATE INDEX ticket_items_sale_line_idx ON ticket_items (sale_line_id);
