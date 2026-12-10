import { test } from "node:test";
import assert from "node:assert/strict";
import { createFakeD1 } from "./helpers/fake-d1.mjs";

const insertPlayer = (db, name) =>
  db.prepare("INSERT INTO players (name) VALUES (?)").bind(name).run();
const insertPlay = (db) =>
  db
    .prepare(
      "INSERT INTO plays (game_id, game_name, played_at, logged_by) VALUES (1, 'Azul', '2026-12-10T00:00:00.000Z', 'a@example.com')"
    )
    .run();

test("schema: player names are unique ignoring case", async () => {
  const { db, close } = createFakeD1();
  await insertPlayer(db, "Sam");
  await assert.rejects(() => insertPlayer(db, "sam"));
  close();
});

test("schema: deleting a play removes its lines and expansions", async () => {
  const { db, close } = createFakeD1();
  const p = await insertPlayer(db, "Sam");
  const play = await insertPlay(db);
  const playId = play.meta.last_row_id;
  await db
    .prepare("INSERT INTO play_players (play_id, player_id, score, is_winner) VALUES (?, ?, 10, 1)")
    .bind(playId, p.meta.last_row_id)
    .run();
  await db
    .prepare("INSERT INTO play_expansions (play_id, game_id, game_name) VALUES (?, 2, 'Azul: Joker')")
    .bind(playId)
    .run();
  await db.prepare("DELETE FROM plays WHERE id = ?").bind(playId).run();
  const lines = await db.prepare("SELECT * FROM play_players").all();
  const exps = await db.prepare("SELECT * FROM play_expansions").all();
  assert.equal(lines.results.length, 0);
  assert.equal(exps.results.length, 0);
  close();
});

test("schema: a player with a play line cannot be deleted", async () => {
  const { db, close } = createFakeD1();
  const p = await insertPlayer(db, "Sam");
  const play = await insertPlay(db);
  await db
    .prepare("INSERT INTO play_players (play_id, player_id) VALUES (?, ?)")
    .bind(play.meta.last_row_id, p.meta.last_row_id)
    .run();
  await assert.rejects(() =>
    db.prepare("DELETE FROM players WHERE id = ?").bind(p.meta.last_row_id).run()
  );
  close();
});

test("batch rolls back every statement when one fails", async () => {
  const { db, close } = createFakeD1();
  await assert.rejects(() =>
    db.batch([
      db.prepare("INSERT INTO players (name) VALUES (?)").bind("Ann"),
      db.prepare("INSERT INTO players (name) VALUES (?)").bind("ann"),
    ])
  );
  const rows = await db.prepare("SELECT * FROM players").all();
  assert.equal(rows.results.length, 0);
  close();
});

test("first() returns null when no row matches", async () => {
  const { db, close } = createFakeD1();
  assert.equal(await db.prepare("SELECT * FROM players WHERE id = ?").bind(99).first(), null);
  close();
});
