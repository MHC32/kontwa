-- The look of the cards. The store has its own, and each card keeps the one it was printed with:
-- when the owner changes the store's, the cards already in customers' hands stay as they are.
ALTER TABLE stores ADD COLUMN card_design text NOT NULL DEFAULT 'soley'
  CHECK (card_design IN ('auvan', 'gwo-k', 'soley', 'panyen', 'madras', 'taptap', 'lanme', 'bannann'));
ALTER TABLE store_cards ADD COLUMN design text NOT NULL DEFAULT 'soley'
  CHECK (design IN ('auvan', 'gwo-k', 'soley', 'panyen', 'madras', 'taptap', 'lanme', 'bannann'));
