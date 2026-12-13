// All SQL lives here. `db` is a D1 database binding.

const toPlayer = (row) => ({
  id: row.id,
  name: row.name,
  is_regular: !!row.is_regular,
  is_active: !!row.is_active,
});

const isUniqueViolation = (err) => /UNIQUE constraint failed/i.test(String(err && err.message));

function duplicateName() {
  const err = new Error("A player with that name already exists");
  err.code = "duplicate_name";
  return err;
}

// ── Players ────────────────────────────────────────────────────────────────

export async function listPlayers(db) {
  const { results } = await db
    .prepare("SELECT id, name, is_regular, is_active FROM players ORDER BY is_regular DESC, name COLLATE NOCASE ASC")
    .all();
  return results.map(toPlayer);
}

export async function getPlayer(db, id) {
  const row = await db.prepare("SELECT id, name, is_regular, is_active FROM players WHERE id = ?").bind(id).first();
  return row ? toPlayer(row) : null;
}

export async function createPlayer(db, { name, is_regular }) {
  try {
    const res = await db
      .prepare("INSERT INTO players (name, is_regular) VALUES (?, ?)")
      .bind(name, is_regular ? 1 : 0)
      .run();
    return getPlayer(db, res.meta.last_row_id);
  } catch (err) {
    if (isUniqueViolation(err)) throw duplicateName();
    throw err;
  }
}

export async function updatePlayer(db, id, patch) {
  const sets = [];
  const args = [];
  if (patch.name !== undefined) { sets.push("name = ?"); args.push(patch.name); }
  if (patch.is_regular !== undefined) { sets.push("is_regular = ?"); args.push(patch.is_regular ? 1 : 0); }
  if (patch.is_active !== undefined) { sets.push("is_active = ?"); args.push(patch.is_active ? 1 : 0); }
  if (sets.length) {
    try {
      await db.prepare(`UPDATE players SET ${sets.join(", ")} WHERE id = ?`).bind(...args, id).run();
    } catch (err) {
      if (isUniqueViolation(err)) throw duplicateName();
      throw err;
    }
  }
  return getPlayer(db, id);
}

export async function deletePlayer(db, id) {
  if (!(await getPlayer(db, id))) return "missing";
  const used = await db.prepare("SELECT 1 AS used FROM play_players WHERE player_id = ? LIMIT 1").bind(id).first();
  if (used) return "has_plays";
  await db.prepare("DELETE FROM players WHERE id = ?").bind(id).run();
  return "deleted";
}

// ── Plays ──────────────────────────────────────────────────────────────────

// Which of these player ids do not exist?
export async function unknownPlayerIds(db, ids) {
  if (!ids.length) return [];
  const marks = ids.map(() => "?").join(", ");
  const { results } = await db.prepare(`SELECT id FROM players WHERE id IN (${marks})`).bind(...ids).all();
  const known = new Set(results.map((r) => r.id));
  return ids.filter((id) => !known.has(id));
}

function assemble(playRows, lineRows, expansionRows) {
  const byId = new Map();
  const plays = playRows.map((row) => {
    const play = {
      id: row.id,
      game_id: row.game_id,
      game_name: row.game_name,
      played_at: row.played_at,
      notes: row.notes,
      expansions: [],
      players: [],
    };
    byId.set(row.id, play);
    return play;
  });
  for (const line of lineRows) {
    const play = byId.get(line.play_id);
    if (play) play.players.push({ player_id: line.player_id, score: line.score, is_winner: !!line.is_winner });
  }
  for (const exp of expansionRows) {
    const play = byId.get(exp.play_id);
    if (play) play.expansions.push({ game_id: exp.game_id, game_name: exp.game_name });
  }
  return plays;
}

const PLAY_COLUMNS = "id, game_id, game_name, played_at, notes";
const LINE_SQL = "SELECT play_id, player_id, score, is_winner FROM play_players";
const EXPANSION_SQL = "SELECT play_id, game_id, game_name FROM play_expansions";

// Three queries joined in memory, whatever the number of plays.
export async function listPlays(db) {
  const [plays, lines, expansions] = await db.batch([
    db.prepare(`SELECT ${PLAY_COLUMNS} FROM plays ORDER BY played_at DESC, id DESC`),
    db.prepare(`${LINE_SQL} ORDER BY play_id, position, player_id`),
    db.prepare(`${EXPANSION_SQL} ORDER BY play_id, game_name COLLATE NOCASE`),
  ]);
  return assemble(plays.results, lines.results, expansions.results);
}

export async function getPlay(db, id) {
  const [plays, lines, expansions] = await db.batch([
    db.prepare(`SELECT ${PLAY_COLUMNS} FROM plays WHERE id = ?`).bind(id),
    db.prepare(`${LINE_SQL} WHERE play_id = ? ORDER BY position, player_id`).bind(id),
    db.prepare(`${EXPANSION_SQL} WHERE play_id = ? ORDER BY game_name COLLATE NOCASE`).bind(id),
  ]);
  return assemble(plays.results, lines.results, expansions.results)[0] || null;
}

// Statements that attach lines and expansions to a play. `playIdSql` is a SQL
// expression for the play's id, with `playIdArgs` as its bound values.
function childStatements(db, value, playIdSql, playIdArgs) {
  const statements = [];
  value.players.forEach((line, position) => {
    statements.push(
      db
        .prepare(`INSERT INTO play_players (play_id, player_id, score, is_winner, position) VALUES (${playIdSql}, ?, ?, ?, ?)`)
        .bind(...playIdArgs, line.player_id, line.score, line.is_winner ? 1 : 0, position)
    );
  });
  for (const exp of value.expansions) {
    statements.push(
      db
        .prepare(`INSERT INTO play_expansions (play_id, game_id, game_name) VALUES (${playIdSql}, ?, ?)`)
        .bind(...playIdArgs, exp.game_id, exp.game_name)
    );
  }
  return statements;
}

// The play, its lines and its expansions are written in one transaction.
export async function createPlay(db, value, email) {
  // A batch cannot pass one statement's result to the next, so the children
  // refer to the row just inserted in the same transaction: ids only grow.
  const newest = "(SELECT MAX(id) FROM plays)";
  const results = await db.batch([
    db
      .prepare("INSERT INTO plays (game_id, game_name, played_at, notes, logged_by) VALUES (?, ?, ?, ?, ?)")
      .bind(value.game_id, value.game_name, value.played_at, value.notes, email),
    ...childStatements(db, value, newest, []),
  ]);
  return getPlay(db, results[0].meta.last_row_id);
}

// Keeps logged_by and created_at; everything else is replaced.
export async function replacePlay(db, id, value) {
  if (!(await getPlay(db, id))) return null;
  await db.batch([
    db
      .prepare(
        "UPDATE plays SET game_id = ?, game_name = ?, played_at = ?, notes = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?"
      )
      .bind(value.game_id, value.game_name, value.played_at, value.notes, id),
    db.prepare("DELETE FROM play_players WHERE play_id = ?").bind(id),
    db.prepare("DELETE FROM play_expansions WHERE play_id = ?").bind(id),
    ...childStatements(db, value, "?", [id]),
  ]);
  return getPlay(db, id);
}

export async function deletePlay(db, id) {
  const res = await db.prepare("DELETE FROM plays WHERE id = ?").bind(id).run();
  return res.meta.changes > 0;
}

// ── Collection ─────────────────────────────────────────────────────────────
// Games live in 'live'; a refresh builds 'draft' and then swaps it in.

const now = () => new Date().toISOString();

// { games, refreshed_at } sorted by name, or null before the first refresh.
export async function getCollection(db) {
  const { results } = await db.prepare("SELECT data FROM collection_games WHERE slot = 'live'").all();
  if (!results.length) return null;
  const games = results.map((r) => JSON.parse(r.data));
  games.sort((a, b) => String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase()) || a.id - b.id);
  const meta = await db.prepare("SELECT refreshed_at FROM collection_meta WHERE slot = 'live'").first();
  return { games, refreshed_at: meta ? meta.refreshed_at : null };
}

// Starts a refresh: throws away any old draft and stores these games.
export async function replaceDraft(db, games) {
  const insert = db.prepare("INSERT INTO collection_games (slot, id, data, enriched) VALUES ('draft', ?, ?, 0)");
  await db.batch([
    db.prepare("DELETE FROM collection_games WHERE slot = 'draft'"),
    ...games.map((g) => insert.bind(g.id, JSON.stringify(g))),
  ]);
}

// The draft games with these ids that exist.
export async function getDraftGames(db, ids) {
  if (!ids.length) return [];
  const marks = ids.map(() => "?").join(",");
  const { results } = await db
    .prepare("SELECT id, data FROM collection_games WHERE slot = 'draft' AND id IN (" + marks + ")")
    .bind(...ids)
    .all();
  const byId = new Map(results.map((r) => [r.id, JSON.parse(r.data)]));
  return ids.filter((id) => byId.has(id)).map((id) => byId.get(id));
}

export async function saveDraftDetails(db, games) {
  if (!games.length) return;
  const update = db.prepare("UPDATE collection_games SET data = ?, enriched = 1 WHERE slot = 'draft' AND id = ?");
  await db.batch(games.map((g) => update.bind(JSON.stringify(g), g.id)));
}

const CARRIED = ["mechanics", "categories", "designers", "artists", "publishers", "expands", "weight"];

// Swaps the draft in as the live collection. A game whose details never
// arrived keeps what the previous refresh knew about it.
// Resolves { total, added, removed, incomplete }, or null if there is no draft.
export async function publishDraft(db) {
  const draft = (await db.prepare("SELECT id, data, enriched FROM collection_games WHERE slot = 'draft'").all()).results;
  if (!draft.length) return null;
  const live = (await db.prepare("SELECT id, data FROM collection_games WHERE slot = 'live'").all()).results;
  const liveById = new Map(live.map((r) => [r.id, r.data]));
  const draftIds = new Set(draft.map((r) => r.id));

  const patch = db.prepare("UPDATE collection_games SET data = ? WHERE slot = 'draft' AND id = ?");
  const patches = [];
  let incomplete = 0;
  for (const row of draft) {
    if (row.enriched) continue;
    incomplete++;
    if (!liveById.has(row.id)) continue;
    const game = JSON.parse(row.data);
    const old = JSON.parse(liveById.get(row.id));
    for (const key of CARRIED) if (old[key] !== undefined) game[key] = old[key];
    game.image = game.image || old.image || null;
    game.thumbnail = game.thumbnail || old.thumbnail || null;
    patches.push(patch.bind(JSON.stringify(game), row.id));
  }

  await db.batch([
    ...patches,
    db.prepare("DELETE FROM collection_games WHERE slot = 'live'"),
    db.prepare("UPDATE collection_games SET slot = 'live' WHERE slot = 'draft'"),
    db
      .prepare("INSERT INTO collection_meta (slot, refreshed_at) VALUES ('live', ?) ON CONFLICT (slot) DO UPDATE SET refreshed_at = excluded.refreshed_at")
      .bind(now()),
  ]);

  return {
    total: draft.length,
    added: draft.filter((r) => !liveById.has(r.id)).length,
    removed: live.filter((r) => !draftIds.has(r.id)).length,
    incomplete,
  };
}
