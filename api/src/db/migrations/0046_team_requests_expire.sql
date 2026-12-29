-- Decided by Hantz (29/12/2026): without the second founder, no grave action. A request nobody decided on
-- within 7 days expires by itself, and the journal says so (admin/routes/requests.ts).
ALTER TABLE team_requests DROP CONSTRAINT team_requests_state_check;
ALTER TABLE team_requests ADD CONSTRAINT team_requests_state_check CHECK (state IN ('pending', 'approved', 'refused', 'cancelled', 'expired'));
