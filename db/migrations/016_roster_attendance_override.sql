-- Attendance marks corrected by a TL, manager or Super Admin (the mark is otherwise worked out from staffed time).
-- One row per agent per day; deleting the row goes back to the worked-out mark. Additive only.

CREATE TABLE IF NOT EXISTS roster_attendance_override (
  agent_email  text NOT NULL,                  -- official email, lower-case
  day          date NOT NULL,
  mark         text NOT NULL CHECK (mark IN ('P','HD','A','UPL')),
  reason       text NOT NULL CHECK (length(reason) BETWEEN 1 AND 300),
  team_key     text NOT NULL,
  set_by       text NOT NULL,
  set_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agent_email, day)
);
