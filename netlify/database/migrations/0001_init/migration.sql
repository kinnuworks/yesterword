CREATE TABLE teams (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_demo BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE lines (
  id SERIAL PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  is_sample BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX lines_team_created ON lines (team_id, created_at DESC);

CREATE TABLE puzzles (
  id SERIAL PRIMARY KEY,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  setter TEXT NOT NULL,          -- setter key: claude | gpt | gemini
  model TEXT NOT NULL,           -- exact model id sent through AI Gateway
  rows INTEGER NOT NULL,
  cols INTEGER NOT NULL,
  words JSONB NOT NULL,          -- placed words: answer, clue, author, line_id, row, col, dir, number
  line_ids INTEGER[] NOT NULL,
  proposed INTEGER NOT NULL,     -- answers the setter proposed
  passed INTEGER NOT NULL,       -- answers that passed every automatic check
  checks JSONB NOT NULL,         -- per proposed answer: which checks failed
  latency_ms INTEGER NOT NULL,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX puzzles_team_created ON puzzles (team_id, created_at DESC);

CREATE TABLE solves (
  id SERIAL PRIMARY KEY,
  puzzle_id INTEGER NOT NULL REFERENCES puzzles(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  seconds INTEGER NOT NULL,
  revealed INTEGER NOT NULL DEFAULT 0,
  stars SMALLINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX solves_puzzle ON solves (puzzle_id);
