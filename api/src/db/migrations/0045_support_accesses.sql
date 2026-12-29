-- A visit of the support team to a business: read-only, one hour at most, with its reason. The owner sees the list.
CREATE TABLE support_accesses (
  id          int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  business_id int NOT NULL REFERENCES businesses(id),
  member_id   int NOT NULL REFERENCES team_members(id),
  reason      text NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  opened_at   timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  closed_at   timestamptz, -- by hand; past expires_at, the visit is over without anyone closing it
  CHECK (expires_at > opened_at AND expires_at <= opened_at + interval '1 hour'),
  CHECK (closed_at IS NULL OR closed_at >= opened_at)
);
CREATE INDEX support_accesses_business_idx ON support_accesses (business_id, id DESC);
