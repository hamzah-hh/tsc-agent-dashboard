-- An agent can no longer cancel a confirmed day off on their own: they ask, and the TL decides.
-- The entry stays approved (and counted) while the request waits. Additive only.

ALTER TABLE roster_entry ADD COLUMN IF NOT EXISTS cancel_requested_at timestamptz;
--;;
ALTER TABLE roster_entry ADD COLUMN IF NOT EXISTS cancel_note text CHECK (length(cancel_note) <= 300);
