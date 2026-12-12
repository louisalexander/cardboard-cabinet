-- Play log: players, plays, per-player lines and expansions used.
CREATE TABLE players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  is_regular INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE plays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id INTEGER NOT NULL,
  game_name TEXT NOT NULL,
  played_at TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  logged_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE INDEX plays_played_at ON plays (played_at DESC, id DESC);
CREATE INDEX plays_game ON plays (game_id);

CREATE TABLE play_players (
  play_id INTEGER NOT NULL REFERENCES plays(id) ON DELETE CASCADE,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE RESTRICT,
  score REAL,
  is_winner INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0, -- order the lines were entered in
  PRIMARY KEY (play_id, player_id)
);

CREATE TABLE play_expansions (
  play_id INTEGER NOT NULL REFERENCES plays(id) ON DELETE CASCADE,
  game_id INTEGER NOT NULL,
  game_name TEXT NOT NULL,
  PRIMARY KEY (play_id, game_id)
);
