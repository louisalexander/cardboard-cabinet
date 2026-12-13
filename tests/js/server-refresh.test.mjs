import { test } from "node:test";
import assert from "node:assert/strict";
import { harness } from "./helpers/ctx.mjs";
import { onRequestPost as start } from "../../functions/api/edit/refresh/start.js";
import { onRequestPost as details } from "../../functions/api/edit/refresh/details.js";
import { onRequestPost as finish } from "../../functions/api/edit/refresh/finish.js";
import { onRequestGet as collection } from "../../functions/api/collection.js";

const ENV = { BGG_USERNAME: "someone", BGG_PASSWORD: "pw" };

const item = (id, name) =>
  `<item objecttype="thing" objectid="${id}" subtype="boardgame"><name sortindex="1">${name}</name><yearpublished>2020</yearpublished></item>`;
const xml = (...items) => `<items totalitems="${items.length}">${items.join("")}</items>`;

// A stand-in for BoardGameGeek. `opts.collection` is the XML to serve;
// `opts.broken` lists game ids whose details request fails.
function fakeBgg(t, opts) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    calls.push({ url: url.href, init });
    if (url.pathname === "/login/api/v1") {
      if (opts.badLogin) return new Response("{}", { status: 400 });
      return new Response("{}", { status: 200, headers: { "Set-Cookie": "SessionID=sess1; Path=/" } });
    }
    if (url.pathname === "/xmlapi2/collection") {
      if (opts.collectionStatus) return new Response("", { status: opts.collectionStatus });
      return new Response(opts.collection, { status: 200 });
    }
    const id = Number(url.searchParams.get("objectid"));
    if ((opts.broken || []).includes(id)) return new Response("nope", { status: 500 });
    if (url.pathname === "/api/geekitems") {
      return Response.json({ item: { links: { boardgamemechanic: [{ name: "Mech " + id }], expandsboardgame: [] } } });
    }
    if (url.pathname === "/api/dynamicinfo") return Response.json({ item: { stats: { avgweight: "2.5" } } });
    return new Response("unexpected", { status: 404 });
  });
  return calls;
}

const post = (h, handler, body = {}, env = ENV) => h.call(handler, { method: "POST", body, env });

test("GET /api/collection is empty until a refresh has finished", async () => {
  const h = harness();
  const res = await h.call(collection);
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, { games: [], refreshed_at: null });
  h.close();
});

test("a full refresh: start, details, finish, then the collection is served", async (t) => {
  const h = harness();
  const calls = fakeBgg(t, { collection: xml(item(2, "Brass"), item(1, "Azul")) });

  const s = await post(h, start);
  assert.equal(s.status, 200);
  assert.deepEqual(s.json, { total: 2, ids: [2, 1] });
  // The collection request carries the login cookie.
  const coll = calls.find((c) => c.url.includes("/xmlapi2/collection"));
  assert.match(coll.init.headers.Cookie, /SessionID=sess1/);
  // Nothing is live yet.
  assert.deepEqual((await h.call(collection)).json.games, []);

  const d = await post(h, details, { ids: [2, 1] });
  assert.equal(d.status, 200);
  assert.deepEqual(d.json, { done: [2, 1], failed: [] });

  const f = await post(h, finish);
  assert.equal(f.status, 200);
  assert.deepEqual(f.json, { total: 2, added: 2, removed: 0, incomplete: 0 });

  const c = await h.call(collection);
  assert.equal(c.status, 200);
  assert.deepEqual(c.json.games.map((g) => g.name), ["Azul", "Brass"]);
  assert.deepEqual(c.json.games[0].mechanics, ["Mech 1"]);
  assert.equal(c.json.games[0].weight, 2.5);
  assert.match(c.json.refreshed_at, /^\d{4}-\d{2}-\d{2}T/);
  h.close();
});

test("a second refresh reports games added and removed", async (t) => {
  const h = harness();
  fakeBgg(t, { collection: xml(item(1, "Azul"), item(2, "Brass")) });
  await post(h, start);
  await post(h, details, { ids: [1, 2] });
  await post(h, finish);

  t.mock.restoreAll();
  fakeBgg(t, { collection: xml(item(2, "Brass"), item(3, "Cascadia"), item(4, "Dune")) });
  await post(h, start);
  await post(h, details, { ids: [2, 3, 4] });
  const f = await post(h, finish);
  assert.deepEqual(f.json, { total: 3, added: 2, removed: 1, incomplete: 0 });
  assert.deepEqual((await h.call(collection)).json.games.map((g) => g.id), [2, 3, 4]);
  h.close();
});

test("when details fail for a game, finish keeps what the last refresh knew", async (t) => {
  const h = harness();
  fakeBgg(t, { collection: xml(item(1, "Azul"), item(2, "Brass")) });
  await post(h, start);
  await post(h, details, { ids: [1, 2] });
  await post(h, finish);

  t.mock.restoreAll();
  fakeBgg(t, { collection: xml(item(1, "Azul"), item(2, "Brass"), item(3, "Cascadia")), broken: [1, 3] });
  await post(h, start);
  const d = await post(h, details, { ids: [1, 2, 3] });
  assert.deepEqual(d.json, { done: [2], failed: [1, 3] });
  const f = await post(h, finish);
  assert.deepEqual(f.json, { total: 3, added: 1, removed: 0, incomplete: 2 });
  const games = (await h.call(collection)).json.games;
  assert.deepEqual(games.find((g) => g.id === 1).mechanics, ["Mech 1"]); // carried over
  assert.equal(games.find((g) => g.id === 1).weight, 2.5);
  assert.deepEqual(games.find((g) => g.id === 3).mechanics, []); // never known
  h.close();
});

test("start refuses to begin when BGG returns no games, and leaves the live copy alone", async (t) => {
  const h = harness();
  fakeBgg(t, { collection: xml(item(1, "Azul")) });
  await post(h, start);
  await post(h, details, { ids: [1] });
  await post(h, finish);

  t.mock.restoreAll();
  fakeBgg(t, { collection: xml() });
  const s = await post(h, start);
  assert.equal(s.status, 502);
  assert.match(s.json.error, /no games/i);
  assert.equal((await post(h, finish)).status, 409);
  assert.equal((await h.call(collection)).json.games.length, 1);
  h.close();
});

test("start maps BGG failures to readable errors", async (t) => {
  const h = harness();
  fakeBgg(t, { badLogin: true });
  const bad = await post(h, start);
  assert.equal(bad.status, 502);
  assert.match(bad.json.error, /username or password/i);

  t.mock.restoreAll();
  fakeBgg(t, { collectionStatus: 429 });
  const limited = await post(h, start);
  assert.equal(limited.status, 502);
  assert.match(limited.json.error, /rate limit/i);
  h.close();
});

test("start without a configured BGG account → 503, and BGG is never called", async (t) => {
  const h = harness();
  const calls = fakeBgg(t, { collection: xml(item(1, "Azul")) });
  const res = await post(h, start, {}, {});
  assert.equal(res.status, 503);
  assert.equal(calls.length, 0);
  h.close();
});

test("details validates ids: a list of at most 15 positive integers", async (t) => {
  const h = harness();
  fakeBgg(t, { collection: xml(item(1, "Azul")) });
  await post(h, start);
  assert.equal((await post(h, details, {})).status, 400);
  assert.equal((await post(h, details, { ids: [] })).status, 400);
  assert.equal((await post(h, details, { ids: ["1; DROP"] })).status, 400);
  assert.equal((await post(h, details, { ids: Array.from({ length: 16 }, (_, i) => i + 1) })).status, 400);
  h.close();
});

test("details ignores ids that are not in the draft and never calls BGG for them", async (t) => {
  const h = harness();
  const calls = fakeBgg(t, { collection: xml(item(1, "Azul")) });
  await post(h, start);
  const before = calls.length;
  const d = await post(h, details, { ids: [999] });
  assert.deepEqual(d.json, { done: [], failed: [] });
  assert.equal(calls.length, before);
  h.close();
});

test("finish with no draft → 409", async () => {
  const h = harness();
  assert.equal((await post(h, finish)).status, 409);
  h.close();
});

test("no response from the refresh endpoints contains the BGG password", async (t) => {
  const h = harness();
  fakeBgg(t, { collection: xml(item(1, "Azul")) });
  const texts = [
    (await post(h, start, {}, { BGG_USERNAME: "someone", BGG_PASSWORD: "s3cret-pw" })).text,
    (await post(h, details, { ids: [1] })).text,
    (await post(h, finish)).text,
    (await h.call(collection)).text,
  ];
  for (const text of texts) assert.ok(!text.includes("s3cret-pw"));
  h.close();
});
