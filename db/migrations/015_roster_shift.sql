-- Shift start times set by a TL or manager for Store and Pre Sales callers, one per agent per day.
-- A day with a weekly off or planned leave has no shift (the server refuses it; an off later wins on screens).
-- Statements are separated by a line containing only "--;;". Additive only.

CREATE TABLE IF NOT EXISTS roster_shift (
  agent_email  text NOT NULL,                  -- official email, lower-case
  day          date NOT NULL,
  start_time   text NOT NULL CHECK (start_time ~ '^[0-2][0-9]:[0-5][0-9]$'),  -- 'HH:MM', 24 h; the allowed list is in the code
  team_key     text NOT NULL,                  -- snapshot when set
  is_test      boolean NOT NULL DEFAULT false,
  set_by       text NOT NULL,
  set_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_email, day)
);
--;;
CREATE INDEX IF NOT EXISTS roster_shift_team_day_idx ON roster_shift (team_key, day);
