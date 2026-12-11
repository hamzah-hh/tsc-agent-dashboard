-- Trainings: PKTs (product knowledge tests) uploaded by trainers, taken once and timed by agents (owner, 11 Dec 2026).
-- Statements are separated by a line containing only "--;;". Additive only.

-- One PKT; its id is the PKT Sr. No. agents see
CREATE TABLE IF NOT EXISTS training_pkt (
  id             bigserial PRIMARY KEY,
  topic          text NOT NULL CHECK (length(topic) BETWEEN 1 AND 120),
  pkt_date       date NOT NULL,
  due_date       date NOT NULL CHECK (due_date >= pkt_date),
  duration_min   int  NOT NULL CHECK (duration_min BETWEEN 1 AND 240),
  passing_marks  int  NOT NULL CHECK (passing_marks >= 0),
  question_count int  NOT NULL CHECK (question_count BETWEEN 1 AND 200),
  audience       jsonb NOT NULL DEFAULT '{}'::jsonb,   -- { types: ['HO','STORE','PRE_SALES'], locations: [] = all }
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active','withdrawn')),
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
--;;
CREATE TABLE IF NOT EXISTS training_question (
  pkt_id    bigint NOT NULL REFERENCES training_pkt(id) ON DELETE CASCADE,
  q_no      int    NOT NULL,
  kind      text   NOT NULL CHECK (kind IN ('MCQ','PARA')),
  question  text   NOT NULL,
  options   jsonb  NOT NULL DEFAULT '[]'::jsonb,
  answer    int,                                        -- MCQ: 1 to 4
  keywords  jsonb  NOT NULL DEFAULT '[]'::jsonb,        -- paragraph: every keyword must appear
  PRIMARY KEY (pkt_id, q_no)
);
--;;
-- One attempt per agent per PKT (no re-attempts)
CREATE TABLE IF NOT EXISTS training_attempt (
  pkt_id        bigint NOT NULL REFERENCES training_pkt(id) ON DELETE CASCADE,
  agent_email   text   NOT NULL,
  started_at    timestamptz NOT NULL DEFAULT now(),
  ends_at       timestamptz NOT NULL,
  submitted_at  timestamptz,
  submit_reason text CHECK (submit_reason IN ('submitted','left_page','time_up')),
  answers       jsonb NOT NULL DEFAULT '{}'::jsonb,
  score         int,
  passed        boolean,
  PRIMARY KEY (pkt_id, agent_email)
);
--;;
CREATE INDEX IF NOT EXISTS training_attempt_agent_idx ON training_attempt (agent_email);
--;;
-- When each agent was last reminded about PKTs still to do (at most every 6 hours)
CREATE TABLE IF NOT EXISTS training_reminder (
  agent_email  text PRIMARY KEY,
  last_sent_at timestamptz NOT NULL
);
