import { test } from "node:test";
import assert from "node:assert/strict";
import { validatePlay, validatePlayer } from "../../server/validate.js";

const play = (over = {}) => ({
  game_id: 266192,
  game_name: "Wingspan",
  played_at: "2026-12-10T20:15:00.000Z",
  players: [
    { player_id: 1, score: 92, is_winner: true },
    { player_id: 2, score: 87, is_winner: false },
  ],
  ...over,
});

test("accepts a minimal two-player play", () => {
  const r = validatePlay(play());
  assert.equal(r.ok, true);
  assert.deepEqual(r.value, {
    game_id: 266192,
    game_name: "Wingspan",
    played_at: "2026-12-10T20:15:00.000Z",
    notes: "",
    expansions: [],
    players: [
      { player_id: 1, score: 92, is_winner: true },
      { player_id: 2, score: 87, is_winner: false },
    ],
  });
});

test("normalises played_at to UTC ISO", () => {
  const r = validatePlay(play({ played_at: "2026-12-10T20:15:00-05:00" }));
  assert.equal(r.value.played_at, "2026-12-11T01:15:00.000Z");
});

test("rejects a missing or unparseable played_at", () => {
  assert.ok(validatePlay(play({ played_at: "yesterday" })).fields.played_at);
  assert.ok(validatePlay(play({ played_at: undefined })).fields.played_at);
  assert.ok(validatePlay(play({ played_at: 12345 })).fields.played_at);
});

test("accepts negative and fractional scores and null", () => {
  const r = validatePlay(
    play({
      players: [
        { player_id: 1, score: -5, is_winner: false },
        { player_id: 2, score: 12.5, is_winner: true },
        { player_id: 3, score: null, is_winner: false },
        { player_id: 4, is_winner: false },
      ],
    })
  );
  assert.equal(r.ok, true);
  assert.deepEqual(r.value.players.map((p) => p.score), [-5, 12.5, null, null]);
});

test("rejects a string score with a per-line field error", () => {
  const r = validatePlay(play({ players: [{ player_id: 1, score: "abc", is_winner: false }] }));
  assert.equal(r.ok, false);
  assert.ok(r.fields["players[0].score"]);
});

test("rejects NaN and Infinity scores", () => {
  assert.ok(validatePlay(play({ players: [{ player_id: 1, score: NaN }] })).fields["players[0].score"]);
  assert.ok(validatePlay(play({ players: [{ player_id: 1, score: Infinity }] })).fields["players[0].score"]);
});

test("rejects no players, duplicate players, 21 players", () => {
  assert.ok(validatePlay(play({ players: [] })).fields.players);
  assert.ok(validatePlay(play({ players: undefined })).fields.players);
  const dup = validatePlay(play({ players: [{ player_id: 1 }, { player_id: 1 }] }));
  assert.ok(dup.fields["players[1].player_id"]);
  const many = Array.from({ length: 21 }, (_, i) => ({ player_id: i + 1 }));
  assert.ok(validatePlay(play({ players: many })).fields.players);
});

test("rejects a non-integer or non-positive player id and game id", () => {
  assert.ok(validatePlay(play({ players: [{ player_id: "1" }] })).fields["players[0].player_id"]);
  assert.ok(validatePlay(play({ players: [{ player_id: 0 }] })).fields["players[0].player_id"]);
  assert.ok(validatePlay(play({ game_id: 1.5 })).fields.game_id);
  assert.ok(validatePlay(play({ game_id: -3 })).fields.game_id);
});

test("is_winner must be a boolean when present and defaults to false", () => {
  assert.ok(validatePlay(play({ players: [{ player_id: 1, is_winner: "yes" }] })).fields["players[0].is_winner"]);
  assert.equal(validatePlay(play({ players: [{ player_id: 1 }] })).value.players[0].is_winner, false);
});

test("rejects an expansion equal to the base game and duplicate expansions", () => {
  const same = validatePlay(play({ expansions: [{ game_id: 266192, game_name: "Wingspan" }] }));
  assert.ok(same.fields["expansions[0].game_id"]);
  const dup = validatePlay(
    play({ expansions: [{ game_id: 5, game_name: "A" }, { game_id: 5, game_name: "A" }] })
  );
  assert.ok(dup.fields["expansions[1].game_id"]);
  const many = Array.from({ length: 31 }, (_, i) => ({ game_id: i + 1, game_name: "E" + i }));
  assert.ok(validatePlay(play({ expansions: many })).fields.expansions);
});

test("keeps valid expansions with trimmed names", () => {
  const r = validatePlay(play({ expansions: [{ game_id: 290448, game_name: " European Expansion " }] }));
  assert.deepEqual(r.value.expansions, [{ game_id: 290448, game_name: "European Expansion" }]);
});

test("rejects notes over 2000 chars; trims notes and game_name", () => {
  assert.ok(validatePlay(play({ notes: "x".repeat(2001) })).fields.notes);
  assert.ok(validatePlay(play({ notes: 5 })).fields.notes);
  const r = validatePlay(play({ notes: "  house rules  ", game_name: "  Wingspan " }));
  assert.equal(r.value.notes, "house rules");
  assert.equal(r.value.game_name, "Wingspan");
  assert.ok(validatePlay(play({ game_name: "   " })).fields.game_name);
  assert.ok(validatePlay(play({ game_name: "x".repeat(201) })).fields.game_name);
});

test("allows zero winners and several winners", () => {
  const none = validatePlay(play({ players: [{ player_id: 1, is_winner: false }, { player_id: 2, is_winner: false }] }));
  const both = validatePlay(play({ players: [{ player_id: 1, is_winner: true }, { player_id: 2, is_winner: true }] }));
  assert.equal(none.ok, true);
  assert.equal(both.ok, true);
});

test("validatePlayer trims, rejects empty and 41-char names", () => {
  assert.deepEqual(validatePlayer({ name: "  Sam " }, { partial: false }).value, { name: "Sam", is_regular: false });
  assert.ok(validatePlayer({ name: "   " }, { partial: false }).fields.name);
  assert.ok(validatePlayer({}, { partial: false }).fields.name);
  assert.ok(validatePlayer({ name: "x".repeat(41) }, { partial: false }).fields.name);
  assert.equal(validatePlayer({ name: "x".repeat(40) }, { partial: false }).ok, true);
});

test("validatePlayer partial accepts is_active alone", () => {
  assert.deepEqual(validatePlayer({ is_active: false }, { partial: true }).value, { is_active: false });
  assert.ok(validatePlayer({ is_active: "no" }, { partial: true }).fields.is_active);
  assert.ok(validatePlayer({ is_regular: 1 }, { partial: true }).fields.is_regular);
  assert.equal(validatePlayer({}, { partial: true }).ok, false);
});

test("non-object bodies are rejected", () => {
  for (const body of [null, [], "x", 7, undefined]) {
    assert.equal(validatePlay(body).ok, false);
    assert.equal(validatePlayer(body, { partial: false }).ok, false);
  }
});
