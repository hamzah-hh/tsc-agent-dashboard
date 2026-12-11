-- Optional holidays (OH): a third kind of day off, on days the Super Admin lists (owner, 11 Dec 2026).
-- Widens the kind check of roster_entry; nothing else changes. The constraint was created unnamed in 010, so
-- Postgres named it roster_entry_kind_check.

ALTER TABLE roster_entry DROP CONSTRAINT IF EXISTS roster_entry_kind_check;
--;;
ALTER TABLE roster_entry ADD CONSTRAINT roster_entry_kind_check CHECK (kind IN ('WO','PL','OH'));
