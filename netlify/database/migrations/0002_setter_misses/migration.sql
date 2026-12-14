-- Every time a setter is tried and doesn't produce a usable puzzle (an error, or fewer than 5 answers that fit),
-- so the report card can show how often each model needed another one to step in.
CREATE TABLE setter_misses (
  id SERIAL PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  setter TEXT NOT NULL,
  reason TEXT NOT NULL,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX setter_misses_setter ON setter_misses (setter);
