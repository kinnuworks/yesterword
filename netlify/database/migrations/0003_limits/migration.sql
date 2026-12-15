-- Every request to set a puzzle reserves a row here before any AI call, so the daily caps
-- count attempts (successful or not) and parallel requests can't slip past them.
CREATE TABLE attempts (
  id SERIAL PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  who TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX attempts_created ON attempts (created_at);
-- "who" is a salted hash of the caller's IP address, kept only for rate limits.
ALTER TABLE teams ADD COLUMN who TEXT;
CREATE INDEX teams_who ON teams (who, created_at);
ALTER TABLE solves ADD COLUMN who TEXT;
CREATE INDEX solves_who ON solves (puzzle_id, who);
