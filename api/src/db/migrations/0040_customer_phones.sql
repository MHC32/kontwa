-- The customer's phone: one phone, the shops that know its owner, and a code of thirty seconds to pay with.
CREATE TABLE customer_phones (
  id           int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  token_hash   text NOT NULL UNIQUE,
  last_window  bigint NOT NULL DEFAULT 0, -- the last thirty seconds used to pay: a code works once, and time never goes back
  push_token   text UNIQUE,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- One phone per customer: linking a new one cuts the old one off, which is what a lost phone needs.
CREATE TABLE customer_phone_links (
  customer_id  int PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  phone_id     int NOT NULL REFERENCES customer_phones(id) ON DELETE CASCADE,
  linked_by    int NOT NULL REFERENCES employees(id),
  linked_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customer_phone_links_phone_idx ON customer_phone_links (phone_id);

-- What the shop gives the customer to link a phone. One waiting code per customer; it is deleted when used.
CREATE TABLE phone_link_codes (
  customer_id  int PRIMARY KEY REFERENCES customers(id) ON DELETE CASCADE,
  code_hash    text NOT NULL UNIQUE,
  created_by   int NOT NULL REFERENCES employees(id),
  expires_at   timestamptz NOT NULL
);

-- A phone just read by a till. It stands for the card during the sale being paid, and for that sale only.
CREATE TABLE phone_taps (
  token_hash   text PRIMARY KEY,
  customer_id  int NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  store_id     int NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  expires_at   timestamptz NOT NULL,
  ticket_id    int REFERENCES tickets(id) ON DELETE CASCADE
);
