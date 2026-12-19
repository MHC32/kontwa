-- Store cards: a prepaid card the shop issues itself. The customer pays the shop first, then taps to spend.
-- The chip only carries a random code; the balance lives here, so nobody can edit it with a phone.
CREATE TABLE store_cards (
  id            serial PRIMARY KEY,
  store_id      integer NOT NULL REFERENCES stores(id),
  token_hash    text NOT NULL UNIQUE, -- SHA-256 of the code on the chip: a copy of this table cannot pay
  holder_name   text NOT NULL,
  pin_hmac      text NOT NULL,
  pin_failures  integer NOT NULL DEFAULT 0,
  balance_cents integer NOT NULL DEFAULT 0 CHECK (balance_cents >= 0),
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX store_cards_store_idx ON store_cards (store_id, id);

-- Every change of a balance, never edited: the sum of a card's movements is its balance.
CREATE TABLE store_card_movements (
  id                  serial PRIMARY KEY,
  card_id             integer NOT NULL REFERENCES store_cards(id),
  kind                text NOT NULL CHECK (kind IN ('top_up', 'payment', 'refund', 'cancel')),
  amount_cents        integer NOT NULL CHECK (amount_cents <> 0 AND (amount_cents < 0) = (kind = 'payment')),
  balance_after_cents integer NOT NULL CHECK (balance_after_cents >= 0),
  employee_id         integer NOT NULL REFERENCES employees(id),
  ticket_id           integer REFERENCES tickets(id),
  method_id           integer REFERENCES payment_methods(id), -- how a top-up was paid
  client_id           uuid, -- created by the caller of a top-up, so a resent one never credits twice
  created_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT store_card_movements_client_key UNIQUE (card_id, client_id),
  CONSTRAINT store_card_movements_source CHECK (
    (kind = 'top_up') = (method_id IS NOT NULL AND client_id IS NOT NULL) AND (kind = 'top_up') = (ticket_id IS NULL)
  )
);
CREATE INDEX store_card_movements_card_idx ON store_card_movements (card_id, id DESC);

ALTER TABLE payments ADD COLUMN card_id integer REFERENCES store_cards(id);

ALTER TABLE payment_methods DROP CONSTRAINT payment_methods_kind_check;
ALTER TABLE payment_methods ADD CONSTRAINT payment_methods_kind_check CHECK (kind IN ('cash', 'mobile', 'card', 'store_card', 'other'));
CREATE UNIQUE INDEX payment_methods_store_card_key ON payment_methods (store_id) WHERE kind = 'store_card';
INSERT INTO payment_methods (store_id, name, kind) SELECT id, 'Carte du magasin', 'store_card' FROM stores;
