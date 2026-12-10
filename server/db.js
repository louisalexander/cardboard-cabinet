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
