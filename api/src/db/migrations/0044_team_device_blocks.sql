-- A till or a customer's phone shut out by the Kontwa team says who did it and why. The shop cannot undo it alone.
ALTER TABLE devices
  ADD COLUMN blocked_reason  text CHECK (length(blocked_reason) <= 500),
  ADD COLUMN blocked_by_team int REFERENCES team_members(id),
  ADD CONSTRAINT devices_team_block CHECK (blocked_by_team IS NULL OR blocked_at IS NOT NULL);

-- A blocked phone can no longer pay nor show the points; the card and the points stay the customer's.
ALTER TABLE customer_phones
  ADD COLUMN blocked_at     timestamptz,
  ADD COLUMN blocked_reason text CHECK (length(blocked_reason) <= 500),
  ADD COLUMN blocked_by     int REFERENCES team_members(id),
  ADD CONSTRAINT customer_phones_block CHECK ((blocked_at IS NULL) = (blocked_reason IS NULL));
