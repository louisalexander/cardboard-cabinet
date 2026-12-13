const { test } = require("node:test");
const assert = require("node:assert/strict");
const C = require("../../frontend/plays-core.js");

const games = [
  { id: 10, name: "Wingspan", categories: ["Card Game"], expands: [] },
  { id: 11, name: "Wingspan: Oceania Expansion", categories: ["Expansion for Base-game"], expands: [10] },
  { id: 12, name: "Wingspan: European Expansion", categories: ["Expansion for Base-game"], expands: [10] },
  { id: 20, name: "Azul", categories: ["Abstract Strategy"], expands: [] },
  { id: 21, name: "Azul: Joker Tiles", categories: ["Expansion for Base-game"], expands: [20] },
  { id: 30, name: "Orphan Promo", categories: ["Expansion for Base-game"], expands: [999] },
];
const players = [
  { id: 1, name: "Her", is_regular: true, is_active: true },
  { id: 2, name: "You", is_regular: true, is_active: true },
  { id: 3, name: "Sam", is_regular: false, is_active: true },
  { id: 4, name: "Old Pal", is_regular: false, is_active: false },
];
const line = (player_id, score, is_winner = false) => ({ player_id, score, is_winner });
let nextId = 1;
const play = (game_id, played_at, lines, extra = {}) => ({
  id: nextId++, game_id, game_name: "Game " + game_id, played_at, notes: "", expansions: [], players: lines, ...extra,
});
const plays = [
  play(10, "2026-11-28T20:00:00.000Z", [line(1, 92, true), line(2, 87)]),
  play(10, "2026-11-20T20:00:00.000Z", [line(1, 70), line(2, 81, true)]),
  play(10, "2026-11-10T20:00:00.000Z", [line(1, 90, true), line(2, 80), line(3, 60)]),
  play(20, "2026-10-01T20:00:00.000Z", [line(1, 50, true), line(2, 50, true)]),
  play(20, "2026-10-02T20:00:00.000Z", [line(1, null), line(2, null)]),
  play(20, "2026-10-03T20:00:00.000Z", [line(1, 40), line(3, 55, true)]),
  play(777, "2026-09-01T20:00:00.000Z", [line(2, 5, true), line(4, 3)], { game_name: "Sold Game" }),
];

test("suggestWinners marks the single highest score", () => {
  assert.deepEqual([...C.suggestWinners([line(1, 92), line(2, 87)])], [1]);
});

test("suggestWinners marks both on a tie and nobody with no scores", () => {
  assert.deepEqual([...C.suggestWinners([line(1, 50), line(2, 50), line(3, 10)])].sort(), [1, 2]);
  assert.equal(C.suggestWinners([line(1, null), line(2, null)]).size, 0);
  assert.equal(C.suggestWinners([]).size, 0);
});

test("suggestWinners ignores lines without a score and handles negatives", () => {
  assert.deepEqual([...C.suggestWinners([line(1, null), line(2, -5), line(3, -9)])], [2]);
});

test("parseScore: '' → null, '-5' → -5, '12.5' → 12.5, 'abc' → not ok", () => {
  assert.deepEqual(C.parseScore(""), { ok: true, value: null });
  assert.deepEqual(C.parseScore("   "), { ok: true, value: null });
  assert.deepEqual(C.parseScore("-5"), { ok: true, value: -5 });
  assert.deepEqual(C.parseScore(" 12.5 "), { ok: true, value: 12.5 });
  assert.deepEqual(C.parseScore("0"), { ok: true, value: 0 });
  assert.deepEqual(C.parseScore("abc"), { ok: false });
  assert.deepEqual(C.parseScore("12abc"), { ok: false });
  assert.deepEqual(C.parseScore("Infinity"), { ok: false });
  assert.deepEqual(C.parseScore("1e3"), { ok: false });
});

test("parseScore accepts a decimal comma, as typed on some phone keypads", () => {
  assert.deepEqual(C.parseScore("12,5"), { ok: true, value: 12.5 });
});

test("headToHead counts three-player games both took part in", () => {
  assert.deepEqual(C.headToHead(plays, 1, 2), { games: 5, aWins: 2, bWins: 1, ties: 2 });
});

test("headToHead: both marked → tie, neither marked → tie, play without b → ignored", () => {
  const only = [plays[3], plays[4], plays[5]];
  assert.deepEqual(C.headToHead(only, 1, 2), { games: 2, aWins: 0, bWins: 0, ties: 2 });
});

test("headToHead is symmetric", () => {
  assert.deepEqual(C.headToHead(plays, 2, 1), { games: 5, aWins: 1, bWins: 2, ties: 2 });
});

test("gameRecord returns null for an unplayed game", () => {
  assert.equal(C.gameRecord(plays, 12345, players), null);
});

test("gameRecord counts wins for regulars only and reports the latest played_at", () => {
  assert.deepEqual(C.gameRecord(plays, 10, players), {
    plays: 3,
    wins: [
      { player_id: 1, name: "Her", wins: 2 },
      { player_id: 2, name: "You", wins: 1 },
    ],
    last: "2026-11-28T20:00:00.000Z",
  });
  // Sam won an Azul game but is not a regular.
  assert.deepEqual(C.gameRecord(plays, 20, players).wins.map((w) => w.wins), [1, 1]);
});

test("formatRecord reads like the spec's example", () => {
  const fmt = (iso) => "Nov 28";
  assert.equal(C.formatRecord(C.gameRecord(plays, 10, players), fmt), "3 plays · Her 2 – You 1 · last Nov 28");
  assert.equal(C.formatRecord({ plays: 1, wins: [], last: "x" }, fmt), "1 play · last Nov 28");
});

test("standings include a retired player who has plays, and skip players with none", () => {
  const s = C.standings(plays, players.concat([{ id: 5, name: "Never", is_regular: false, is_active: true }]));
  assert.deepEqual(s, [
    { player_id: 1, name: "Her", plays: 6, wins: 3 },
    { player_id: 2, name: "You", plays: 6, wins: 3 },
    { player_id: 3, name: "Sam", plays: 2, wins: 1 },
    { player_id: 4, name: "Old Pal", plays: 1, wins: 0 },
  ]);
});

test("standings tolerate a line for a player missing from the list", () => {
  const s = C.standings([play(10, "2026-01-01T00:00:00.000Z", [line(99, 1, true)])], players);
  assert.deepEqual(s, [{ player_id: 99, name: "Unknown player", plays: 1, wins: 1 }]);
});

test("isExpansion uses expands, falling back to the category", () => {
  assert.equal(C.isExpansion(games[1]), true);
  assert.equal(C.isExpansion(games[0]), false);
  assert.equal(C.isExpansion({ id: 1, categories: ["Expansion for Base-game"] }), true);
  assert.equal(C.isExpansion({ id: 1 }), false);
});

test("expansionsFor returns only that base game's expansions, by name", () => {
  assert.deepEqual(C.expansionsFor(games, 10).map((g) => g.id), [12, 11]);
  assert.deepEqual(C.expansionsFor(games, 20).map((g) => g.id), [21]);
});

test("expansionsFor falls back to all expansions when no link data exists", () => {
  const unlinked = games.map(({ expands, ...g }) => g);
  assert.equal(C.expansionsFor(unlinked, 10).length, 4);
});

test("baseGamesFor lists owned base games; none for an orphan", () => {
  assert.deepEqual(C.baseGamesFor(games, games[1]).map((g) => g.id), [10]);
  assert.deepEqual(C.baseGamesFor(games, games[5]), []);
});

test("a play whose game_id is not in games still filters and tallies", () => {
  assert.deepEqual(C.filterPlays(plays, { gameId: 777 }).map((p) => p.game_name), ["Sold Game"]);
  assert.equal(C.gameRecord(plays, 777, players).plays, 1);
});

test("filterPlays by player, by both, and with no filter", () => {
  assert.equal(C.filterPlays(plays, { playerId: 3 }).length, 2);
  assert.equal(C.filterPlays(plays, { gameId: 10, playerId: 3 }).length, 1);
  assert.equal(C.filterPlays(plays, {}).length, plays.length);
});

test("toLocalInput/fromLocalInput round-trip", () => {
  const iso = "2026-12-10T20:15:00.000Z";
  const local = C.toLocalInput(iso);
  assert.match(local, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  assert.equal(C.fromLocalInput(local), iso);
  assert.equal(C.fromLocalInput(""), null);
  assert.equal(C.fromLocalInput("garbage"), null);
});

test("formatScore drops a trailing .0 and shows a dash for no score", () => {
  assert.equal(C.formatScore(92), "92");
  assert.equal(C.formatScore(12.5), "12.5");
  assert.equal(C.formatScore(null), "–");
});

test("gameRecord leaves out a regular who has been retired", () => {
  const withRetired = players.map((p) => (p.id === 2 ? { ...p, is_active: false } : p));
  assert.deepEqual(C.gameRecord(plays, 10, withRetired).wins, [{ player_id: 1, name: "Her", wins: 2 }]);
});

test("an expansion whose link lookup failed is still an expansion, offered under every base game", () => {
  const broken = { id: 40, name: "Mystery Expansion", categories: ["Expansion for Base-game"], expands: [] };
  const all = games.concat([broken]);
  assert.equal(C.isExpansion(broken), true);
  assert.deepEqual(C.expansionsFor(all, 10).map((g) => g.id), [40, 12, 11]);
  assert.deepEqual(C.expansionsFor(all, 20).map((g) => g.id), [21, 40]);
  // Linked expansions of other games are still not offered.
  assert.ok(!C.expansionsFor(all, 20).some((g) => g.id === 11));
});
