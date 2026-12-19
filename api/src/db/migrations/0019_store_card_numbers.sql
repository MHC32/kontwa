-- What is printed on the card. Neither number can pay: only the code on the chip does.

-- Starts with 9, which no bank card network uses, so it is never mistaken for a Visa or a Mastercard.
-- ponytail: drawn at random, a repeat inside one shop is refused and the employee tries again; retry here past ~10 000 cards.
ALTER TABLE store_cards ADD COLUMN card_number text NOT NULL DEFAULT '9509' || lpad(floor(random() * 1e8)::int::text, 8, '0');
ALTER TABLE store_cards ADD CONSTRAINT store_cards_number_key UNIQUE (store_id, card_number);

-- 1, 2, 3… in each shop. It stays with the customer when the card is replaced.
ALTER TABLE store_cards ADD COLUMN customer_number integer;
UPDATE store_cards c SET customer_number = n.number
FROM (SELECT id, row_number() OVER (PARTITION BY store_id ORDER BY id) AS number FROM store_cards) n WHERE n.id = c.id;
ALTER TABLE store_cards ALTER COLUMN customer_number SET NOT NULL;
ALTER TABLE store_cards ADD CONSTRAINT store_cards_customer_key UNIQUE (store_id, customer_number);
