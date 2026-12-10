import { test } from "node:test";
import assert from "node:assert/strict";
import { harness } from "./helpers/ctx.mjs";
import { onRequestGet as listPlays } from "../../functions/api/plays.js";
import { onRequestPost as createPlay } from "../../functions/api/edit/plays/index.js";
import { onRequestPut as putPlay, onRequestDelete as deletePlay } from "../../functions/api/edit/plays/[id].js";

function setup() {
  const h = harness();
  h.sqlite.exec("INSERT INTO players (name, is_regular) VALUES ('Her', 1), ('You', 1), ('Sam', 0)");
  return h;
}
const body = (over = {}) => ({
  game_id: 266192,
  game_name: "Wingspan",
  played_at: "2026-12-10T20:15:00.000Z",
  notes: "Automa goals",
  expansions: [{ game_id: 290448, game_name: "European Expansion" }],
  players: [
    { player_id: 1, score: 92, is_winner: true },
    { player_id: 2, score: 87, is_winner: false },
  ],
  ...over,
});
const post = (h, over) => h.call(createPlay, { method: "POST", body: body(over) });
const count = (h, table) => h.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;

test("POST stores a play and GET returns it with lines and expansions", async () => {
  const h = setup();
  const res = await post(h);
  assert.equal(res.status, 201);
  const expected = {
    id: 1,
    game_id: 266192,
    game_name: "Wingspan",
    played_at: "2026-12-10T20:15:00.000Z",
    notes: "Automa goals",
    expansions: [{ game_id: 290448, game_name: "European Expansion" }],
    players: [
      { player_id: 1, score: 92, is_winner: true },
      { player_id: 2, score: 87, is_winner: false },
    ],
  };
  assert.deepEqual(res.json.play, expected);
  assert.deepEqual((await h.call(listPlays)).json.plays, [expected]);
  h.close();
});

test("GET orders newest played_at first, id breaking ties", async () => {
  const h = setup();
  await post(h, { played_at: "2026-12-01T00:00:00.000Z" });
  await post(h, { played_at: "2026-12-09T00:00:00.000Z" });
  await post(h, { played_at: "2026-12-09T00:00:00.000Z" });
  assert.deepEqual((await h.call(listPlays)).json.plays.map((p) => p.id), [3, 2, 1]);
  h.close();
});

test("GET with no plays returns an empty list", async () => {
  const h = setup();
  assert.deepEqual((await h.call(listPlays)).json, { plays: [] });
  h.close();
});

test("GET response contains no logged_by and no '@' anywhere", async () => {
  const h = setup();
  await post(h);
  const res = await h.call(listPlays);
  assert.ok(!res.text.includes("@"));
  assert.ok(!res.text.includes("logged_by"));
  assert.deepEqual(Object.keys(res.json.plays[0]).sort(), ["expansions", "game_id", "game_name", "id", "notes", "played_at", "players"]);
  h.close();
});

test("POST records logged_by from context.data.user", async () => {
  const h = setup();
  await post(h);
  assert.equal(h.sqlite.prepare("SELECT logged_by FROM plays WHERE id = 1").get().logged_by, "owner@example.com");
  h.close();
});

test("POST with an unknown player id → 400 naming the line; nothing stored", async () => {
  const h = setup();
  const res = await post(h, { players: [{ player_id: 1, score: 1 }, { player_id: 77, score: 2 }] });
  assert.equal(res.status, 400);
  assert.ok(res.json.fields["players[1].player_id"]);
  assert.equal(count(h, "plays"), 0);
  h.close();
});

test("POST invalid body → 400 with fields; nothing stored", async () => {
  const h = setup();
  const res = await post(h, { players: [] });
  assert.equal(res.status, 400);
  assert.ok(res.json.fields.players);
  assert.equal(count(h, "plays"), 0);
  h.close();
});

test("POST accepts an inactive player", async () => {
  const h = setup();
  h.sqlite.exec("UPDATE players SET is_active = 0 WHERE id = 3");
  assert.equal((await post(h, { players: [{ player_id: 3, score: 4, is_winner: true }] })).status, 201);
  h.close();
});

test("PUT replaces lines and expansions and keeps logged_by", async () => {
  const h = setup();
  await post(h);
  const res = await h.call(putPlay, {
    method: "PUT",
    params: { id: "1" },
    user: { email: "wife@example.com" },
    body: body({
      notes: "",
      expansions: [],
      players: [
        { player_id: 2, score: 95, is_winner: true },
        { player_id: 3, score: 60, is_winner: false },
      ],
    }),
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.play.players, [
    { player_id: 2, score: 95, is_winner: true },
    { player_id: 3, score: 60, is_winner: false },
  ]);
  assert.deepEqual(res.json.play.expansions, []);
  assert.equal(res.json.play.notes, "");
  assert.equal(count(h, "play_players"), 2);
  assert.equal(count(h, "play_expansions"), 0);
  assert.equal(h.sqlite.prepare("SELECT logged_by FROM plays WHERE id = 1").get().logged_by, "owner@example.com");
  h.close();
});

test("PUT unknown or non-numeric id → 404", async () => {
  const h = setup();
  assert.equal((await h.call(putPlay, { method: "PUT", params: { id: "9" }, body: body() })).status, 404);
  assert.equal((await h.call(putPlay, { method: "PUT", params: { id: "x" }, body: body() })).status, 404);
  h.close();
});

test("PUT with an invalid body leaves the play unchanged", async () => {
  const h = setup();
  await post(h);
  const res = await h.call(putPlay, { method: "PUT", params: { id: "1" }, body: body({ players: [{ player_id: 77 }] }) });
  assert.equal(res.status, 400);
  assert.equal(count(h, "play_players"), 2);
  h.close();
});

test("DELETE removes the play, its lines and expansions; second DELETE → 404", async () => {
  const h = setup();
  await post(h);
  assert.equal((await h.call(deletePlay, { method: "DELETE", params: { id: "1" } })).status, 204);
  assert.equal(count(h, "plays") + count(h, "play_players") + count(h, "play_expansions"), 0);
  assert.equal((await h.call(deletePlay, { method: "DELETE", params: { id: "1" } })).status, 404);
  h.close();
});

test("a failing line insert leaves no play row behind", async () => {
  const h = setup();
  // Remove the player between validation and the write by making the insert fail on the FK.
  const { createPlay: dbCreatePlay } = await import("../../server/db.js");
  await assert.rejects(() =>
    dbCreatePlay(h.db, { ...body(), players: [{ player_id: 1, score: 1, is_winner: false }, { player_id: 404, score: 2, is_winner: false }] }, "o@example.com")
  );
  assert.equal(count(h, "plays"), 0);
  assert.equal(count(h, "play_players"), 0);
  assert.equal(count(h, "play_expansions"), 0);
  h.close();
});

test("co-op loss (no winners) and tie (two winners) round-trip", async () => {
  const h = setup();
  const loss = await post(h, { players: [{ player_id: 1, is_winner: false }, { player_id: 2, is_winner: false }] });
  const tie = await post(h, { players: [{ player_id: 1, score: 50, is_winner: true }, { player_id: 2, score: 50, is_winner: true }] });
  assert.deepEqual(loss.json.play.players.map((p) => p.is_winner), [false, false]);
  assert.deepEqual(tie.json.play.players.map((p) => p.is_winner), [true, true]);
  h.close();
});

test("null score round-trips as null, 12.5 as 12.5, -5 as -5", async () => {
  const h = setup();
  const res = await post(h, { players: [{ player_id: 1, score: null }, { player_id: 2, score: 12.5 }, { player_id: 3, score: -5 }] });
  assert.deepEqual(res.json.play.players.map((p) => p.score), [null, 12.5, -5]);
  h.close();
});

test("player lines keep the order they were sent in", async () => {
  const h = setup();
  const res = await post(h, { players: [{ player_id: 3, score: 1 }, { player_id: 1, score: 2 }, { player_id: 2, score: 3 }] });
  assert.deepEqual(res.json.play.players.map((p) => p.player_id), [3, 1, 2]);
  h.close();
});
