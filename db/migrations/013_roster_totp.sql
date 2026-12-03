-- Authenticator app codes for weekly-off swaps: one encrypted secret per agent.
-- Statements are separated by a line containing only "--;;" (see 010_roster.sql). Additive only.

CREATE TABLE IF NOT EXISTS roster_totp (
  agent_email   text PRIMARY KEY,              -- official email, lower-case
  secret_enc    text NOT NULL,                 -- AES-256-GCM; the key is TOTP_ENC_KEY, never in the database
  confirmed_at  timestamptz,                   -- NULL until the agent has typed a first code
  last_step     bigint NOT NULL DEFAULT 0,     -- the last 30-second step used, so a code works only once
  failed_count  int NOT NULL DEFAULT 0,
  locked_until  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
