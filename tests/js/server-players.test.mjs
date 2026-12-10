import { test } from "node:test";
import assert from "node:assert/strict";
import { harness } from "./helpers/ctx.mjs";
import { onRequestGet as listPlayers } from "../../functions/api/players.js";
import { onRequestPost as createPlayer } from "../../functions/api/edit/players/index.js";
import { onRequestPatch as patchPlayer, onRequestDelete as deletePlayer } from "../../functions/api/edit/players/[id].js";

const add = (h, name, extra = {}) => h.call(createPlayer, { method: "POST", body: { name, ...extra } });

test("POST creates, GET lists regulars first then by name", async () => {
  const h = harness();
  const sam = await add(h, "Sam");
  assert.equal(sam.status, 201);
  assert.deepEqual(sam.json.player, { id: 1, name: "Sam", is_regular: false, is_active: true });
  await add(h, "Zoe", { is_regular: true });
  await add(h, "amy");
  await add(h, "Bea", { is_regular: true });
  const list = await h.call(listPlayers);
  assert.equal(list.status, 200);
  assert.deepEqual(list.json.players.map((p) => p.name), ["Bea", "Zoe", "amy", "Sam"]);
  h.close();
});

test("POST trims the name; ' sam ' after 'Sam' → 409, one row remains", async () => {
  const h = harness();
  await add(h, "Sam");
  const dup = await add(h, " sam ");
  assert.equal(dup.status, 409);
  assert.equal(dup.json.error, "A player with that name already exists");
  assert.equal((await h.call(listPlayers)).json.players.length, 1);
  h.close();
});

test("POST with an empty name → 400 with a field error", async () => {
  const h = harness();
  const res = await add(h, "   ");
  assert.equal(res.status, 400);
  assert.ok(res.json.fields.name);
  h.close();
});

test("POST with a body that is not JSON → 400", async () => {
  const h = harness();
  const res = await h.call(createPlayer, { method: "POST", body: "{nope" });
  assert.equal(res.status, 400);
  h.close();
});

test("PATCH renames, toggles is_regular and is_active", async () => {
  const h = harness();
  await add(h, "Sam");
  const res = await h.call(patchPlayer, { method: "PATCH", params: { id: "1" }, body: { name: "Samuel", is_regular: true, is_active: false } });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.player, { id: 1, name: "Samuel", is_regular: true, is_active: false });
  const one = await h.call(patchPlayer, { method: "PATCH", params: { id: "1" }, body: { is_active: true } });
  assert.deepEqual(one.json.player, { id: 1, name: "Samuel", is_regular: true, is_active: true });
  h.close();
});

test("PATCH rename onto another player's name → 409", async () => {
  const h = harness();
  await add(h, "Sam");
  await add(h, "Amy");
  const res = await h.call(patchPlayer, { method: "PATCH", params: { id: "2" }, body: { name: "SAM" } });
  assert.equal(res.status, 409);
  h.close();
});

test("PATCH can change the case of a player's own name", async () => {
  const h = harness();
  await add(h, "sam");
  const res = await h.call(patchPlayer, { method: "PATCH", params: { id: "1" }, body: { name: "Sam" } });
  assert.equal(res.status, 200);
  assert.equal(res.json.player.name, "Sam");
  h.close();
});

test("PATCH and DELETE unknown or non-numeric id → 404", async () => {
  const h = harness();
  for (const id of ["99", "abc", "1.5", "-1", "0"]) {
    assert.equal((await h.call(patchPlayer, { method: "PATCH", params: { id }, body: { is_active: false } })).status, 404);
    assert.equal((await h.call(deletePlayer, { method: "DELETE", params: { id } })).status, 404);
  }
  h.close();
});

test("DELETE a player with no plays → 204", async () => {
  const h = harness();
  await add(h, "Sam");
  const res = await h.call(deletePlayer, { method: "DELETE", params: { id: "1" } });
  assert.equal(res.status, 204);
  assert.equal((await h.call(listPlayers)).json.players.length, 0);
  h.close();
});

test("DELETE a player with a play → 409 and the player remains", async () => {
  const h = harness();
  await add(h, "Sam");
  h.sqlite.exec("INSERT INTO plays (game_id, game_name, played_at, logged_by) VALUES (1,'Azul','2026-12-10T00:00:00.000Z','o@example.com')");
  h.sqlite.exec("INSERT INTO play_players (play_id, player_id) VALUES (1, 1)");
  const res = await h.call(deletePlayer, { method: "DELETE", params: { id: "1" } });
  assert.equal(res.status, 409);
  assert.equal(res.json.error, "This player has logged plays and can only be retired");
  assert.equal((await h.call(listPlayers)).json.players.length, 1);
  h.close();
});

test("GET includes inactive players, with is_active false", async () => {
  const h = harness();
  await add(h, "Sam");
  await h.call(patchPlayer, { method: "PATCH", params: { id: "1" }, body: { is_active: false } });
  assert.deepEqual((await h.call(listPlayers)).json.players, [{ id: 1, name: "Sam", is_regular: false, is_active: false }]);
  h.close();
});

test("GET never includes an email-like field", async () => {
  const h = harness();
  await add(h, "Sam");
  const res = await h.call(listPlayers);
  assert.ok(!res.text.includes("@"));
  assert.deepEqual(Object.keys(res.json.players[0]).sort(), ["id", "is_active", "is_regular", "name"]);
  h.close();
});
