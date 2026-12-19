-- The people behind the cards: known by name and phone in every shop of the business, with or without a card.
CREATE TABLE customers (
  id             serial PRIMARY KEY,
  business_id    integer NOT NULL REFERENCES businesses(id),
  number         integer NOT NULL, -- 1, 2, 3… printed on the card, kept for life
  full_name      text NOT NULL CHECK (length(full_name) BETWEEN 1 AND 60),
  phone          text CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  note           text CHECK (length(note) <= 200),
  card_earned_at timestamptz, -- once earned, a later refund or a new rule does not take it back
  created_by     integer REFERENCES employees(id), -- nobody: the customer was only a name on a card
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customers_number_key UNIQUE (business_id, number),
  CONSTRAINT customers_phone_key UNIQUE (business_id, phone)
);

-- Every card already given gets its customer, with the number it carries.
INSERT INTO customers (business_id, number, full_name, created_at)
SELECT business_id, customer_number, holder_name, created_at FROM store_cards ORDER BY id;
ALTER TABLE store_cards ADD COLUMN customer_id integer REFERENCES customers(id);
UPDATE store_cards k SET customer_id = c.id FROM customers c WHERE c.business_id = k.business_id AND c.number = k.customer_number;
ALTER TABLE store_cards ALTER COLUMN customer_id SET NOT NULL;
ALTER TABLE store_cards ADD CONSTRAINT store_cards_one_per_customer_key UNIQUE (customer_id);
ALTER TABLE store_cards DROP COLUMN customer_number, DROP COLUMN holder_name; -- said once, by the customer

-- A card may now be a gift, and a gift says why.
ALTER TABLE store_card_events DROP CONSTRAINT store_card_events_check1;
ALTER TABLE store_card_events ADD CONSTRAINT store_card_events_reason_check
  CHECK (kind = 'created' OR (kind IN ('blocked', 'replaced')) = (reason IS NOT NULL));

ALTER TABLE tickets ADD COLUMN customer_id integer REFERENCES customers(id);
UPDATE tickets t SET customer_id = k.customer_id FROM payments p JOIN store_cards k ON k.id = p.card_id WHERE p.ticket_id = t.id;
UPDATE tickets t SET customer_id = s.customer_id FROM tickets s WHERE s.id = t.refund_of AND t.customer_id IS NULL;
CREATE INDEX tickets_customer_idx ON tickets (customer_id, id DESC) WHERE customer_id IS NOT NULL;

-- How a customer gets a card: for nothing, by buying it, or by coming back.
ALTER TABLE businesses
  ADD COLUMN card_rule              text NOT NULL DEFAULT 'free' CHECK (card_rule IN ('free', 'sold', 'purchases', 'amount')),
  ADD COLUMN card_rule_product_id   integer REFERENCES products(id), -- sold: the card is an item like any other, so its price is a sale
  ADD COLUMN card_rule_purchases    integer CHECK (card_rule_purchases > 0),
  ADD COLUMN card_rule_min_cents    integer NOT NULL DEFAULT 0 CHECK (card_rule_min_cents >= 0), -- smaller purchases do not count
  ADD COLUMN card_rule_amount_cents integer CHECK (card_rule_amount_cents > 0),
  ADD CONSTRAINT businesses_card_rule_complete CHECK (CASE card_rule
    WHEN 'sold' THEN card_rule_product_id IS NOT NULL
    WHEN 'purchases' THEN card_rule_purchases IS NOT NULL
    WHEN 'amount' THEN card_rule_amount_cents IS NOT NULL
    ELSE true END);
