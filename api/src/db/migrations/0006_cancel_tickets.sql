-- A sale is never deleted: a manager cancels it, and the ticket stays, saying who, when and why.
ALTER TABLE tickets
  ADD COLUMN cancelled_at  timestamptz,
  ADD COLUMN cancelled_by  integer REFERENCES employees(id),
  ADD COLUMN cancel_reason text;

-- The old rule only allows 'completed' or 'deleted': drop it before rewriting old rows.
ALTER TABLE tickets DROP CONSTRAINT tickets_status_check;

-- Old "deleted" tickets: deleted by the seller who made them, before reasons existed.
UPDATE tickets
SET status = 'cancelled', cancelled_at = deleted_at, cancelled_by = employee_id,
    cancel_reason = 'Supprimé par le vendeur (avant l''annulation par un responsable)'
WHERE status = 'deleted';

ALTER TABLE tickets DROP COLUMN deleted_at;
ALTER TABLE tickets
  ADD CONSTRAINT tickets_status_check CHECK (status IN ('completed', 'cancelled')),
  -- A cancelled ticket always has its who, when and why; a completed one never does.
  ADD CONSTRAINT tickets_cancel_complete CHECK (
    (status = 'cancelled') = (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL AND cancel_reason IS NOT NULL)
  );
