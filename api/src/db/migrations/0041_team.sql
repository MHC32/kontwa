-- Kontwa's own team, who run the console. Nothing in common with a shop's employees:
-- another table, other sessions, another cookie. A shop's password never opens the console, nor the reverse.
CREATE TABLE team_members (
  id                int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email             text NOT NULL CHECK (length(email) BETWEEN 3 AND 120),
  full_name         text NOT NULL CHECK (length(full_name) BETWEEN 1 AND 80),
  role              text NOT NULL CHECK (role IN ('founder', 'billing', 'support', 'tech')),
  -- Two founders at most, and the database says so: each one holds one of two seats.
  founder_seat      smallint UNIQUE CHECK (founder_seat IN (1, 2)),
  password_hash     text, -- NULL until the invitation is accepted
  invite_hash       text UNIQUE, -- like a session: only the hash of the link is kept
  invite_expires_at timestamptz,
  -- The code secret is worked out from this seed and PIN_SECRET: a copy of this table makes no code.
  totp_seed         text,
  totp_enabled_at   timestamptz,
  totp_last_window  bigint NOT NULL DEFAULT 0, -- a code works once, and time never goes back
  status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  last_login_at     timestamptz,
  CHECK ((role = 'founder') = (founder_seat IS NOT NULL)),
  CHECK (totp_enabled_at IS NULL OR totp_seed IS NOT NULL),
  CHECK ((invite_hash IS NULL) = (invite_expires_at IS NULL))
);
CREATE UNIQUE INDEX team_members_email_key ON team_members (lower(email));

-- The cookie holds a random token; only its SHA-256 is kept. A session is half open (password right, code to come)
-- for a few minutes, then replaced by a new token once the code is right.
CREATE TABLE team_sessions (
  token_hash text PRIMARY KEY,
  member_id  int NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
  verified   boolean NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX team_sessions_member_idx ON team_sessions (member_id);

-- Every action of the team: who, as what, when, on which business, why. Name and role are copied as they were then.
CREATE TABLE team_audit (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  member_id   int NOT NULL REFERENCES team_members(id),
  member_name text NOT NULL,
  member_role text NOT NULL,
  type        text NOT NULL CHECK (type IN ('login', 'payment', 'support', 'device', 'team', 'shop')),
  action      text NOT NULL, -- what a program filters on, e.g. 'payment.recorded'
  summary     text NOT NULL CHECK (length(summary) BETWEEN 1 AND 300), -- what a person reads
  business_id int REFERENCES businesses(id),
  reason      text NOT NULL DEFAULT '' CHECK (length(reason) <= 500)
);
CREATE INDEX team_audit_business_idx ON team_audit (business_id, id DESC);
CREATE INDEX team_audit_member_idx ON team_audit (member_id, id DESC);
-- Nobody may erase it, not even a founder: refuse_change() comes from 0018.
CREATE TRIGGER team_audit_append_only BEFORE UPDATE OR DELETE ON team_audit FOR EACH ROW EXECUTE FUNCTION refuse_change();

-- Lower case, without accents: "Solèy" is found by typing "soley". IMMUTABLE, so an index could use it one day.
CREATE FUNCTION fold(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT translate(lower($1), 'àâäáãåèéêëìíîïòóôöõùúûüçñÿ', 'aaaaaaeeeeiiiiooooouuuucny')
$$;
