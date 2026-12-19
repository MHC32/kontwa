-- The rule banks use for contactless cards: a PIN for a big amount, and also once small payments add up.
-- The owner sets both limits; 0 asks for the PIN every time.
ALTER TABLE stores
  ADD COLUMN card_pin_from_cents    integer NOT NULL DEFAULT 100000 CHECK (card_pin_from_cents >= 0),
  ADD COLUMN card_pinless_max_cents integer NOT NULL DEFAULT 200000 CHECK (card_pinless_max_cents >= 0);
-- Spent without a PIN since the last correct one.
ALTER TABLE store_cards ADD COLUMN pinless_cents integer NOT NULL DEFAULT 0 CHECK (pinless_cents >= 0);

-- A top-up typed by mistake is never erased: a second movement takes it back, once, with a reason.
ALTER TABLE store_card_movements
  ADD COLUMN reverses_id integer UNIQUE REFERENCES store_card_movements(id),
  ADD COLUMN reason text,
  DROP CONSTRAINT store_card_movements_kind_check,
  DROP CONSTRAINT store_card_movements_check,
  DROP CONSTRAINT store_card_movements_source,
  ADD CONSTRAINT store_card_movements_kind_check CHECK (kind IN ('top_up', 'top_up_reversal', 'payment', 'refund', 'cancel')),
  ADD CONSTRAINT store_card_movements_sign CHECK (amount_cents <> 0 AND (amount_cents < 0) = (kind IN ('payment', 'top_up_reversal'))),
  ADD CONSTRAINT store_card_movements_source CHECK (
    (kind = 'top_up') = (method_id IS NOT NULL AND client_id IS NOT NULL)
    AND (kind IN ('payment', 'refund', 'cancel')) = (ticket_id IS NOT NULL)
    AND (kind = 'top_up_reversal') = (reverses_id IS NOT NULL AND reason IS NOT NULL)
  );

-- Who created, blocked or replaced a card, and why. An employee who replaces a card could spend it: this names them.
CREATE TABLE store_card_events (
  id          serial PRIMARY KEY,
  card_id     integer NOT NULL REFERENCES store_cards(id),
  kind        text NOT NULL CHECK (kind IN ('created', 'blocked', 'replaced', 'pin_blocked')),
  employee_id integer REFERENCES employees(id), -- NULL: blocked by itself after too many wrong PINs
  reason      text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK ((kind = 'pin_blocked') = (employee_id IS NULL)),
  CHECK ((kind IN ('blocked', 'replaced')) = (reason IS NOT NULL))
);
CREATE INDEX store_card_events_card_idx ON store_card_events (card_id, id DESC);

-- History is only added to, even by a bug in our own code or a hand-typed query.
CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
CREATE TRIGGER store_card_movements_append_only BEFORE UPDATE OR DELETE ON store_card_movements FOR EACH ROW EXECUTE FUNCTION refuse_change();
CREATE TRIGGER store_card_events_append_only BEFORE UPDATE OR DELETE ON store_card_events FOR EACH ROW EXECUTE FUNCTION refuse_change();
