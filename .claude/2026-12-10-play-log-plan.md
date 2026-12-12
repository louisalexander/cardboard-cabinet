# Play Log Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the two owners log plays (players, scores, winners, expansions, notes) from the deployed site into a Cloudflare D1 database, and see history and standings.

**Architecture:** The site stays a static Cloudflare Pages project. Pages Functions under `functions/api/` expose a small JSON API backed by one D1 database. Reads are public; everything under `/api/edit/` sits behind a Cloudflare Access application and is re-checked in a Functions middleware. The browser loads all players and plays once and computes tallies client-side, as it already does for the collection.

**Tech Stack:** Cloudflare Pages Functions (plain JS, ES modules), D1 (SQLite), `jose` for Access token validation, Wrangler 4 (pinned), vanilla JS frontend with no build step, `node --test` for JS tests (using built-in `node:sqlite` as a D1 stand-in), pytest for the export change.

**Spec:** `.claude/2026-12-10-play-log-design.md`

## Global Constraints

- Work on a branch named `play-log`. Commit per task. Do not push.
- Frontend stays vanilla JS with no build step. New frontend files follow `frontend/data.js`: an IIFE that assigns to `window` and to `module.exports`.
- Every string from the API or from `games.json` that reaches `innerHTML` goes through `escapeHtml` (`frontend/app.js:1`). Player names and notes are user input.
- Public endpoints never return `logged_by` or any email address.
- Writes fail closed: if Access configuration is missing or the token is absent or invalid, respond `401`, never proceed.
- Write requests must carry `Content-Type: application/json`; otherwise `415`.
- Error body shape everywhere: `{ "error": string, "fields"?: { [field]: string } }`.
- No player names, email addresses, team domain or Access audience in the repo.
- The play UI must work in portrait on iOS Safari (see commit `071a816` for what went wrong on the showdown).
- Bump the `?v=` query on every script and stylesheet tag in `frontend/index.html` when frontend files change (currently `v=10`; use `v=11`).
- Outward-facing steps need the owner's go-ahead each time: creating the D1 database, applying migrations with `--remote`, setting secrets, `wrangler pages deploy`. Local work does not.
- Node 23 is installed. Tests may rely on `node:sqlite` and on Node loading `.js` files with `import`/`export` syntax as ES modules. If either fails, stop and report rather than adding a build step.

## Review Focus

1. **Session expires while the form is open.** Saving gets a redirect or `401`. Expected: the form stays open with everything typed, and says to sign in again. (Task 10)
2. **A play refers to a game that has left `games.json`.** Expected: history shows the stored `game_name`; nothing throws. (Tasks 8, 11)
3. **The API is missing or failing on page load.** Expected: `404` on `/api/players` hides play features silently (local FastAPI); any other failure shows "Play log unavailable" and the collection still works. (Task 9)
4. **Player name collides after trimming or by case** (`" sam "` vs `Sam`). Expected: `409` with a clear message; no duplicate row. (Task 5)
5. **Odd score input and double-taps.** `""` is no score, `-5` and `12.5` are accepted, `abc` is rejected next to the field; a tie pre-marks both; tapping Save twice creates one play. (Tasks 2, 8, 10)

## File Structure

```
package.json                     wrangler (dev), jose; npm scripts
wrangler.jsonc                   Pages config: output dir, D1 binding
.dev.vars.example                local stand-in identity (real .dev.vars is git-ignored)
migrations/0001_play_log.sql     schema
server/config.js                 PUBLIC_READS switch
server/http.js                   json(), error(), readJson()
server/validate.js               validatePlayer(), validatePlay()  (pure)
server/auth.js                   authenticate()
server/db.js                     all SQL
functions/api/players.js         GET
functions/api/plays.js           GET
functions/api/edit/_middleware.js
functions/api/edit/me.js         GET
functions/api/edit/signin.js     GET
functions/api/edit/players/index.js   POST
functions/api/edit/players/[id].js    PATCH, DELETE
functions/api/edit/plays/index.js     POST
functions/api/edit/plays/[id].js      PUT, DELETE
frontend/plays-core.js           pure logic: winners, tallies, expansions, dates
frontend/plays-api.js            fetch wrappers
frontend/plays-ui.js             log form, history, standings, players
tests/js/helpers/fake-d1.mjs     D1 binding over node:sqlite
tests/js/server-*.test.mjs       server tests
tests/js/plays-core.test.js      frontend logic tests
```

`server/` sits outside `functions/` so its files are not turned into routes.

---

### Task 1: Scaffolding, schema, D1 test stand-in

**Files:**
- Create: `package.json`, `wrangler.jsonc`, `.dev.vars.example`, `migrations/0001_play_log.sql`, `tests/js/helpers/fake-d1.mjs`, `tests/js/server-schema.test.mjs`
- Modify: `.gitignore` (add `node_modules/`, `.dev.vars`, `.wrangler/`), `Makefile` (`test-js`, `deploy`, new `dev-pages`)

**Interfaces:**
- Produces: `createFakeD1(): { db, close() }` where `db` supports `prepare(sql).bind(...args).all() → {results}`, `.first() → row|null`, `.run() → {meta:{last_row_id, changes}}`, and `db.batch([stmt,...])` which runs all statements in one transaction and rolls back on any error. It applies every file in `migrations/` in name order on creation and turns on `PRAGMA foreign_keys`.
- Produces: binding name `DB`.

- [ ] **Step 1:** `git checkout -b play-log`.
- [ ] **Step 2:** Create `package.json` (`"private": true`, devDependency `wrangler` at the current 4.x, dependency `jose`), run `npm install`. Create `wrangler.jsonc`:

```jsonc
{
  "name": "cardboard-cabinet",
  "pages_build_output_dir": "frontend",
  "compatibility_date": "2026-12-10",
  "d1_databases": [
    { "binding": "DB", "database_name": "cardboard-cabinet-plays",
      "database_id": "SET-AT-ROLLOUT", "migrations_dir": "migrations" }
  ]
}
```

- [ ] **Step 3:** Write the failing test `tests/js/server-schema.test.mjs`:

```js
test("schema: player names are unique ignoring case", () => {
  insertPlayer(db, "Sam");
  assert.throws(() => insertPlayer(db, "sam"));
});
test("schema: deleting a play removes its lines and expansions", ...);
test("schema: a player with a play line cannot be deleted", ...); // FK restrict
test("batch rolls back every statement when one fails", ...);
```

- [ ] **Step 4:** Run `node --test tests/js/server-schema.test.mjs`. Expected: FAIL (helper missing).
- [ ] **Step 5:** Write `migrations/0001_play_log.sql`:

```sql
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
  PRIMARY KEY (play_id, player_id)
);
CREATE TABLE play_expansions (
  play_id INTEGER NOT NULL REFERENCES plays(id) ON DELETE CASCADE,
  game_id INTEGER NOT NULL,
  game_name TEXT NOT NULL,
  PRIMARY KEY (play_id, game_id)
);
```

- [ ] **Step 6:** Implement `createFakeD1()` in `tests/js/helpers/fake-d1.mjs` over `node:sqlite`'s `DatabaseSync(":memory:")`.
- [ ] **Step 7:** Run the test. Expected: PASS.
- [ ] **Step 8:** Makefile: `test-js` runs `node --test tests/js/*.test.js tests/js/*.test.mjs`; `deploy` becomes `npx wrangler pages deploy` (reads `wrangler.jsonc`; keep the `PROJECT` override as `--project-name`); add `dev-pages: npx wrangler pages dev`. Create `.dev.vars.example` containing `DEV_IDENTITY_EMAIL=you@example.com`.
- [ ] **Step 9:** `npx wrangler d1 migrations apply DB --local` then `npx wrangler pages dev` and `curl -s localhost:8788/data/games.json | head -c 80`. Expected: JSON. Stop the server.
- [ ] **Step 10:** Commit: `chore: scaffold Pages Functions, D1 schema and test stand-in`.

### Task 2: Request validation (pure)

**Files:**
- Create: `server/validate.js`, `tests/js/server-validate.test.mjs`

**Interfaces:**
- Produces: `validatePlayer(body, {partial}) → {ok:true, value:{name?, is_regular?, is_active?}} | {ok:false, fields}`. `name` is trimmed, 1–40 chars. With `partial:false`, `name` is required and `is_regular` defaults to `false`.
- Produces: `validatePlay(body) → {ok:true, value} | {ok:false, fields}` where `value` is `{game_id:int, game_name:string, played_at:string, notes:string, expansions:[{game_id:int, game_name:string}], players:[{player_id:int, score:number|null, is_winner:boolean}]}`.

Rules: `game_id` positive integer; `game_name` trimmed 1–200; `played_at` must parse as a date and is normalised with `toISOString()`; `notes` optional, trimmed, max 2000; `players` 1–20 entries with unique `player_id`; `score` is `null`/absent or a finite number (strings are rejected, the browser sends numbers); `expansions` optional, max 30, unique `game_id`, none equal to the play's own `game_id`. Field keys in `fields` use paths such as `players[1].score`.

- [ ] **Step 1:** Write failing tests, including:

```js
test("accepts a minimal two-player play", ...);
test("normalises played_at to UTC ISO", () => {
  const r = validatePlay(play({ played_at: "2026-12-10T20:15:00-05:00" }));
  assert.equal(r.value.played_at, "2026-12-11T01:15:00.000Z");
});
test("accepts negative and fractional scores and null", ...);   // -5, 12.5, null
test("rejects a string score with a per-line field error", () => {
  const r = validatePlay(play({ players: [{ player_id: 1, score: "abc", is_winner: false }] }));
  assert.ok(r.fields["players[0].score"]);
});
test("rejects no players, duplicate players, 21 players", ...);
test("rejects an expansion equal to the base game and duplicate expansions", ...);
test("rejects notes over 2000 chars; trims notes and game_name", ...);
test("allows zero winners and several winners", ...);
test("validatePlayer trims, rejects empty and 41-char names", ...);
test("validatePlayer partial accepts is_active alone", ...);
test("non-object bodies are rejected", ...);                    // null, [], "x"
```

- [ ] **Step 2:** Run `node --test tests/js/server-validate.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement both functions in `server/validate.js`.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: validate player and play payloads`.

### Task 3: Sign-in check, `me`, `signin`

**Files:**
- Create: `server/config.js`, `server/http.js`, `server/auth.js`, `functions/api/edit/_middleware.js`, `functions/api/edit/me.js`, `functions/api/edit/signin.js`, `tests/js/server-auth.test.mjs`

**Interfaces:**
- Produces: `PUBLIC_READS = true` (`server/config.js`).
- Produces: `json(data, status=200)`, `error(status, message, fields?)`, `readJson(request) → Promise<object>` which throws an object `{status:415}` when the content type is not JSON and `{status:400}` on unparseable JSON (`server/http.js`).
- Produces: `authenticate(request, env, verify = verifyAccessJwt) → Promise<{email:string}|null>` (`server/auth.js`).
- Produces: in every handler under `/api/edit/`, `context.data.user` is `{email}`.

`authenticate` behaviour:
1. If `env.DEV_IDENTITY_EMAIL` is set **and** the request hostname is `localhost` or `127.0.0.1`, return that email. On any other hostname the variable is ignored.
2. Take the token from the `Cf-Access-Jwt-Assertion` header, else the `CF_Authorization` cookie. None → `null`.
3. If `env.ACCESS_TEAM_DOMAIN` or `env.ACCESS_AUD` is missing → `null`.
4. `verifyAccessJwt(token, env)` uses `jose`: `createRemoteJWKSet(new URL(env.ACCESS_TEAM_DOMAIN + "/cdn-cgi/access/certs"))`, `jwtVerify(token, jwks, {issuer: env.ACCESS_TEAM_DOMAIN, audience: env.ACCESS_AUD})`. Any throw, or a payload without `email` → `null`.

Middleware: `null` → `error(401, "Sign in required")`; otherwise set `context.data.user` and call `context.next()`. For methods other than `GET`, reject non-JSON content types with `415` before the handler runs.

`me`: `json({email})`. `signin`: `302` to the `return` query parameter when it starts with `/` and not `//` or `/\`; otherwise to `/`.

- [ ] **Step 1:** Write failing tests with an injected `verify`:

```js
test("no token → null", ...);
test("header token verified → email", ...);
test("cookie token is used when header is absent", ...);
test("missing ACCESS_AUD → null even with a token", ...);
test("verify throwing → null", ...);
test("payload without email → null", ...);
test("DEV_IDENTITY_EMAIL works on localhost", ...);
test("DEV_IDENTITY_EMAIL is ignored on cardboard-cabinet.pages.dev", ...);
test("middleware returns 401 and does not call next when unauthenticated", ...);
test("middleware returns 415 for POST without JSON content type", ...);
test("signin redirects to a local path and refuses //evil.example and https://evil.example", ...);
```

- [ ] **Step 2:** Run `node --test tests/js/server-auth.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement the five files.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** `cp .dev.vars.example .dev.vars`, `make dev-pages`, then `curl -s localhost:8788/api/edit/me` → `{"email":"you@example.com"}`. Remove the line from `.dev.vars`, restart, same call → `401`. Restore it.
- [ ] **Step 6:** Commit: `feat: Access sign-in check for /api/edit`.

### Task 4: Confirm path-only sign-in on the live project (owner-gated)

This is the spec's open risk. It needs the owner at the dashboard and a deploy, so ask before starting. Tasks 5–11 and the docs in Task 12 are local and may proceed while this waits: both fallbacks in the spec (whole-site sign-in, or a custom domain) leave the code unchanged.

- [ ] **Step 1:** Ask the owner to approve creating the D1 database and deploying the branch as it stands (the site plus `/api/edit/me` and `/api/edit/signin`; no data yet).
- [ ] **Step 2:** `npx wrangler d1 create cardboard-cabinet-plays`; put the returned id in `wrangler.jsonc`; `npx wrangler d1 migrations apply DB --remote`.
- [ ] **Step 3:** Owner, in Zero Trust → Access → Applications: create a self-hosted application with public hostname `cardboard-cabinet.pages.dev` and path `api/edit`, Google as the only login method, and an Allow policy listing the two Google addresses. Copy the application's audience tag.
- [ ] **Step 4:** Owner runs `npx wrangler pages secret put ACCESS_TEAM_DOMAIN` (value `https://<team>.cloudflareaccess.com`) and `npx wrangler pages secret put ACCESS_AUD`.
- [ ] **Step 5:** `make deploy`. Verify: `/` loads signed out with no prompt; `curl -si https://cardboard-cabinet.pages.dev/api/edit/me` is a redirect to the team login or a `401`, never `200`; in a browser, `/api/edit/signin` goes through Google and lands on `/`, after which `/api/edit/me` shows the owner's email; a Google account outside the policy is refused.
- [ ] **Step 6:** If the dashboard refuses the hostname or the path is not enforced, stop and take the two alternatives from the spec back to the owner. Otherwise record the working dashboard steps for Task 11 and commit: `chore: bind production D1`.

### Task 5: Players API

**Files:**
- Create: `server/db.js`, `functions/api/players.js`, `functions/api/edit/players/index.js`, `functions/api/edit/players/[id].js`, `tests/js/server-players.test.mjs`

**Interfaces:**
- Consumes: `createFakeD1`, `validatePlayer`, `json`, `error`, `readJson`, `authenticate`, `PUBLIC_READS`.
- Produces in `server/db.js`: `listPlayers(db) → Promise<Player[]>`, `createPlayer(db, {name, is_regular}) → Promise<Player>`, `updatePlayer(db, id, patch) → Promise<Player|null>`, `deletePlayer(db, id) → Promise<"deleted"|"missing"|"has_plays">`. `Player` is `{id, name, is_regular:boolean, is_active:boolean}`; a unique-name violation throws an error with `code: "duplicate_name"`.
- Produces routes: `GET /api/players → {players}` ordered regulars first, then by name; `POST /api/edit/players → 201 {player}`; `PATCH /api/edit/players/:id → {player}`; `DELETE /api/edit/players/:id → 204`.
- Produces: `guardRead(context) → Promise<Response|null>` in `server/auth.js`: returns `null` when `PUBLIC_READS` is true, otherwise `401` unless `authenticate` succeeds. Both public GET handlers call it first.

Status codes: `400` validation, `404` unknown id or non-numeric id, `409 {error:"A player with that name already exists"}`, `409 {error:"This player has logged plays and can only be retired"}`.

Tests call the exported `onRequestGet`/`onRequestPost`/… with `{request, env:{DB}, params, data:{user}}`.

- [ ] **Step 1:** Write failing tests:

```js
test("POST creates, GET lists regulars first then by name", ...);
test("POST trims the name; ' sam ' after 'Sam' → 409, one row remains", ...);
test("PATCH renames, toggles is_regular and is_active", ...);
test("PATCH rename onto another player's name → 409", ...);
test("PATCH and DELETE unknown or non-numeric id → 404", ...);
test("DELETE a player with no plays → 204", ...);
test("DELETE a player with a play → 409 and the player remains", ...);
test("GET includes inactive players, with is_active false", ...);
test("GET never includes an email-like field", ...);
```

- [ ] **Step 2:** Run `node --test tests/js/server-players.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: players API`.

### Task 6: Plays API

**Files:**
- Modify: `server/db.js`
- Create: `functions/api/plays.js`, `functions/api/edit/plays/index.js`, `functions/api/edit/plays/[id].js`, `tests/js/server-plays.test.mjs`

**Interfaces:**
- Produces in `server/db.js`: `listPlays(db) → Promise<Play[]>`, `createPlay(db, value, email) → Promise<Play>`, `replacePlay(db, id, value) → Promise<Play|null>`, `deletePlay(db, id) → Promise<boolean>`, `unknownPlayerIds(db, ids) → Promise<number[]>`.
- `Play` is `{id, game_id, game_name, played_at, notes, expansions:[{game_id, game_name}], players:[{player_id, score, is_winner:boolean}]}`. No `logged_by`, `created_at` or `updated_at`.
- Routes: `GET /api/plays → {plays}` ordered `played_at DESC, id DESC`; `POST /api/edit/plays → 201 {play}`; `PUT /api/edit/plays/:id → {play}`; `DELETE /api/edit/plays/:id → 204`.

`listPlays` uses three queries (plays, all lines, all expansions) joined in JS, not one query per play. Create and replace write the play row, its lines and its expansions in a single `db.batch`; replace deletes the old lines and expansions in the same batch and sets `updated_at`, keeping `logged_by` and `created_at`. A `player_id` that does not exist → `400` with `fields["players[i].player_id"]`. Inactive players are accepted (old plays stay editable).

- [ ] **Step 1:** Write failing tests:

```js
test("POST stores a play and GET returns it with lines and expansions", ...);
test("GET orders newest played_at first, id breaking ties", ...);
test("GET response contains no logged_by and no '@' anywhere", ...);
test("POST records logged_by from context.data.user", ...);       // checked by SQL
test("POST with an unknown player id → 400 naming the line; nothing stored", ...);
test("POST invalid body → 400 with fields; nothing stored", ...);
test("PUT replaces lines and expansions and keeps logged_by", ...);
test("PUT unknown id → 404", ...);
test("DELETE removes the play, its lines and expansions; second DELETE → 404", ...);
test("a failing line insert leaves no play row behind", ...);     // atomicity
test("co-op loss (no winners) and tie (two winners) round-trip", ...);
test("null score round-trips as null, 12.5 as 12.5, -5 as -5", ...);
```

- [ ] **Step 2:** Run `node --test tests/js/server-plays.test.mjs`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `make test-js`. Expected: all PASS.
- [ ] **Step 5:** With `make dev-pages` running, create a player and a play with `curl` against `/api/edit/…`, then `curl localhost:8788/api/plays`. Expected: the play.
- [ ] **Step 6:** Commit: `feat: plays API`.

### Task 7: Which base game an expansion belongs to (export)

**Files:**
- Modify: `app/models.py` (`Game`), `app/bgg.py:181-225` (`fetch_game_links`), `tests/unit/test_export.py`, `tests/js/fixtures/sample.json`
- Regenerate: `frontend/data/games.json`

**Interfaces:**
- Produces: every game in `games.json` has `expands: number[]`, the BGG ids of the base games it expands; `[]` for base games.

- [ ] **Step 1:** Find the key. Pick an expansion id from `frontend/data/games.json` (category `Expansion for Base-game`) and run `curl -s 'https://boardgamegeek.com/api/geekitems?nosession=1&objecttype=thing&objectid=<id>' | python3 -c "import json,sys; print(list(json.load(sys.stdin)['item']['links'].keys()))"`. Identify the key whose entries are the base game(s) (each entry has `objectid` and `name`). Use that key below. If no key carries it, stop and report; the form's fallback (all owned expansions) still works.
- [ ] **Step 2:** Write failing tests in `tests/unit/test_export.py`:

```python
def test_game_expands_defaults_to_empty_list(): ...
def test_games_to_json_includes_expands(): ...          # [] and [266192]
async def test_fetch_game_links_reads_base_game_ids():  # mocked geekitems payload
    ...
    assert game.expands == [266192]
```

- [ ] **Step 3:** Run `pytest tests/unit/test_export.py -v`. Expected: FAIL.
- [ ] **Step 4:** Add `expands: List[int] = Field(default_factory=list)` to `Game`; in `fetch_game_links` fill it from the key found in Step 1, as integers. Leave `db_models.py` and `db_storage.py` alone.
- [ ] **Step 5:** Run `make test`. Expected: PASS (the FastAPI tests must be unaffected).
- [ ] **Step 6:** Add `expands` to each fixture game in `tests/js/fixtures/sample.json` and add one expansion entry that expands an existing fixture game. Run `make test-js`; fix fixture-count assertions in `tests/js/data.test.js` only if the added entry changes them, by giving the new entry values that the existing filters exclude or by updating expected lists.
- [ ] **Step 7:** `make export`. Check: `python3 -c "import json; g=json.load(open('frontend/data/games.json')); e=[x for x in g if x['expands']]; print(len(e))"`. Expected: about 32. Review `git diff --stat frontend/data/games.json`.
- [ ] **Step 8:** Commit: `feat: export which base game each expansion expands`.

### Task 8: Frontend logic (pure)

**Files:**
- Create: `frontend/plays-core.js`, `tests/js/plays-core.test.js`

**Interfaces (all on `window.PlaysCore` and `module.exports`):**
- `isExpansion(game) → boolean` — `expands.length > 0`, or category `Expansion for Base-game` when `expands` is missing.
- `expansionsFor(games, baseId) → Game[]` — owned games whose `expands` includes `baseId`, by name. If no game in `games` has a non-empty `expands` at all, return every expansion (fallback).
- `baseGamesFor(games, expansion) → Game[]` — owned base games it expands.
- `parseScore(text) → {ok:true, value:number|null} | {ok:false}` — `""`/whitespace → `null`; finite numbers incl. `-5`, `12.5`; anything else not ok.
- `suggestWinners(lines) → Set<player_id>` — ids with the highest non-null score; empty when no line has a score.
- `gameRecord(plays, gameId, players) → null | {plays:number, wins:[{player_id, name, wins}], last:string}` — `wins` lists regular players only, in player order; `null` when the game has no plays.
- `standings(plays, players) → [{player_id, name, plays, wins}]` — players with at least one play, most wins first, then most plays, then name.
- `headToHead(plays, aId, bId) → {games, aWins, bWins, ties}` — only plays containing both; a win for the one marked winner, a tie when both or neither are.
- `filterPlays(plays, {gameId, playerId}) → Play[]`.
- `toLocalInput(iso) → "YYYY-MM-DDTHH:mm"` and `fromLocalInput(text) → iso|null` for `<input type="datetime-local">`, in the browser's zone.
- `formatRecord(record) → string` — e.g. `6 plays · Her 4 – You 2 · last Nov 28`; `1 play`; omits the wins part when there are no regular players.

- [ ] **Step 1:** Write failing tests, including:

```js
test("suggestWinners marks both on a tie and nobody with no scores", ...);
test("parseScore: '' → null, '-5' → -5, '12.5' → 12.5, 'abc' → not ok", ...);
test("headToHead counts three-player games both took part in", ...);
test("headToHead: both marked → tie, neither marked → tie, play without b → ignored", ...);
test("gameRecord returns null for an unplayed game", ...);
test("gameRecord counts wins for regulars only and reports the latest played_at", ...);
test("standings include a retired player who has plays", ...);
test("expansionsFor returns only that base game's expansions", ...);
test("expansionsFor falls back to all expansions when no link data exists", ...);
test("a play whose game_id is not in games still filters and tallies", ...);
test("toLocalInput/fromLocalInput round-trip", ...);
```

- [ ] **Step 2:** Run `node --test tests/js/plays-core.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: play tallies and helpers`.

### Task 9: Loading the log, records on games, sign-in state

**Files:**
- Create: `frontend/plays-api.js`, `frontend/plays-ui.js`
- Modify: `frontend/index.html`, `frontend/app.js` (`renderTileView` ~344, `renderListView` ~379, `DOMContentLoaded` ~678), `frontend/styles.css`

**Interfaces:**
- `window.PlaysApi`: `load() → Promise<{status:"ok", players, plays} | {status:"absent"} | {status:"error"}>` (`absent` when `GET /api/players` is `404`); `me() → Promise<string|null>` (any failure, including a redirect, is `null`; use `fetch(..., {redirect:"manual"})`); `savePlayer(body, id?)`, `deletePlayer(id)`, `savePlay(body, id?)`, `deletePlay(id)` each resolving `{ok:true, data}` or `{ok:false, status, error, fields}` with `status: 401` for a redirect or opaque response.
- `window.PlaysUI`: `init({games, rerender})`, `state` (`{status, players, plays, email}`), `recordHtml(game) → string` (escaped; `""` when none or when the game is an expansion), `logButtonHtml(game) → string` (`""` unless signed in), `openLog(gameOrNull, playOrNull)`, `openHistory()`.
- Header gains `#plays-history` ("📒 Play log"), `#plays-log` ("＋ Log a play", hidden unless signed in), `#plays-signin` (link to `/api/edit/signin?return=<current path>`, hidden when signed in) and `#plays-status` (shows "Play log unavailable" on `error`). With status `absent` all four stay hidden.
- `index.html` adds `<div id="plays-overlay" hidden>` and the three scripts after `data.js`, before `app.js`.

`app.js` calls `PlaysUI.init` after the collection loads without awaiting it, and re-renders results when the log arrives. Tiles and list rows insert `PlaysUI.recordHtml(g)` and `PlaysUI.logButtonHtml(g)`; one delegated click handler on `#results` opens the form for `[data-log-game-id]`. For an expansion, the button opens the form for its first owned base game with that expansion ticked; if it has no owned base game, no button.

- [ ] **Step 1:** Implement `plays-api.js` and the loading, header and record parts of `plays-ui.js`; wire `app.js`, `index.html`, `styles.css`; bump `?v=11`.
- [ ] **Step 2:** `make test-js`. Expected: PASS (existing tests unaffected).
- [ ] **Step 3:** With `make dev-pages` and the play created in Task 6: the game's tile and list row show its record; the header shows the log buttons. Stop the server and run `make dev` (FastAPI): the collection works and no play controls appear, with no console errors. Then, under `dev-pages`, temporarily make `functions/api/players.js` return `500`: "Play log unavailable" shows and filtering still works. Revert.
- [ ] **Step 4:** Commit: `feat: show play records on games`.

### Task 10: Log, edit and delete a play; add a player inline

**Files:**
- Modify: `frontend/plays-ui.js`, `frontend/styles.css`, `frontend/showdown.js` (`renderChampion` ~160)

**Behaviour:**
- `openLog(game, play)` renders the form from the spec into `#plays-overlay`: game (fixed when given, otherwise a search box over base games), `datetime-local` defaulting to now, expansion checkboxes from `PlaysCore.expansionsFor`, one line per player with a score input (`inputmode="decimal"`) and a winner toggle, "+ add player" (choose an active player not yet on the form, or type a new name, which calls `savePlayer` and adds the line), notes, Cancel, Save. New plays preselect regular active players.
- Winner marks follow `PlaysCore.suggestWinners` as scores change until the person touches a winner toggle; after that they are left alone.
- Save: parse each score with `parseScore` and show an inline error on a bad one without sending; disable Save while the request is in flight; on `{ok:true}` update `PlaysUI.state.plays`, close, re-render results; on `fields`, show each message at its field; on `401`, keep the form and show "Your sign-in expired. Sign in again, then press Save." with a sign-in link that opens in a new tab; on any other failure show the error text and keep the form.
- Editing uses the same form with a Delete button that asks for confirmation.
- Escape and a close button dismiss the overlay; focus returns to the opener. Follow the showdown overlay's structure and its iOS portrait fix.
- The showdown champion screen gets a "Log a play" button (signed in only) that closes the showdown and opens the form for the champion.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** `make test-js`. Expected: PASS.
- [ ] **Step 3:** Under `make dev-pages`, check each line of Review Focus items 1 and 5 by hand: remove `DEV_IDENTITY_EMAIL` and restart while a filled form is open, then Save (form survives, message shown); enter `abc` as a score; enter equal scores (both marked); double-click Save (one play in `/api/plays`). Also: add a third player by name from the form; log from an expansion tile; edit a play's score and winner; delete a play; narrow the window to 390px wide and repeat one save.
- [ ] **Step 4:** Commit: `feat: log, edit and delete plays`.

### Task 11: History, standings and player management

**Files:**
- Modify: `frontend/plays-ui.js`, `frontend/styles.css`

**Behaviour:**
- `openHistory()` shows, in `#plays-overlay`: standings (`PlaysCore.standings`), a head-to-head line for two chosen players (defaulting to the first two regulars; hidden with fewer than two players), filters by game and by player, and the plays newest first in the layout from the spec ("A logged play"), dates in the viewer's local time. A play whose game is not in the collection shows its stored name.
- Signed in: each play has Edit (opens the form from Task 10); a "Players" section lists all players with rename, regular toggle, retire/restore, and delete (offered only when the player has no plays; a `409` shows the server's message). Signed out: none of these controls exist in the DOM.
- With no plays yet: "No plays logged yet." and, signed in with no players, a prompt to add players first.

- [ ] **Step 1:** Implement.
- [ ] **Step 2:** `make test-js`. Expected: PASS.
- [ ] **Step 3:** Under `make dev-pages`: standings and head-to-head change after adding, editing and deleting plays; filters work; retire a player and confirm they vanish from the form's picker but stay in history; insert a play for a game id not in `games.json` with `curl` and confirm it displays. Remove `DEV_IDENTITY_EMAIL`, restart: everything is readable, no edit controls, and `curl -X DELETE localhost:8788/api/edit/plays/1 -H 'content-type: application/json'` → `401`.
- [ ] **Step 4:** Commit: `feat: play history, standings and player management`.

### Task 12: Docs and rollout (owner-gated)

**Files:**
- Modify: `DEPLOY.md`, `README.md`, `CLAUDE.md`

- [ ] **Step 1:** Update the three docs: the deployed site now has Pages Functions and a D1 database; local play-log development is `make dev-pages` with `.dev.vars`; `make test-js` covers the server; the Access application steps exactly as they worked in Task 4; how to add or remove an allowed Google address; `npx wrangler d1 migrations apply DB --remote` for future schema changes; D1 Time Travel as the recovery route.
- [ ] **Step 2:** Run `make test` and `make test-js`. Expected: all PASS. Commit: `docs: play log setup and deployment`.
- [ ] **Step 3:** Ask the owner before deploying. Then `make deploy`.
- [ ] **Step 4:** Verify on `https://cardboard-cabinet.pages.dev` against the spec's "Done when": signed out, everything is readable and `curl -X POST …/api/edit/plays -H 'content-type: application/json' -d '{}'` does not return `2xx`; signed in on a phone, add both players, mark them regular, log a two-player game from its tile, see it in the history and on the tile; add a third player during logging; edit then delete a play and watch the tallies change.
- [ ] **Step 5:** Report the results to the owner, including anything that did not match. Merging `play-log` into `main` is the owner's call.
