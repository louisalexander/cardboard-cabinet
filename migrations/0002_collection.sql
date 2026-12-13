-- The game collection, refreshed from BoardGameGeek. A refresh builds the
-- 'draft' copy game by game, then swaps it in as 'live' in one step.
CREATE TABLE collection_games (
  slot TEXT NOT NULL CHECK (slot IN ('live', 'draft')),
  id INTEGER NOT NULL,          -- BGG game id
  data TEXT NOT NULL,           -- one game as JSON, same shape as games.json
  enriched INTEGER NOT NULL DEFAULT 0, -- 1 once mechanics, weight etc. are in
  PRIMARY KEY (slot, id)
);

CREATE TABLE collection_meta (
  slot TEXT PRIMARY KEY CHECK (slot IN ('live', 'draft')),
  refreshed_at TEXT NOT NULL
);
