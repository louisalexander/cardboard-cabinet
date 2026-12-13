# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Cardboard Cabinet** is a web app for managing and browsing board game collections from BoardGameGeek (BGG). It consists of a FastAPI backend (Python) and a vanilla JS frontend.

The deployed site is Cloudflare Pages: the collection is a static export (`frontend/data/games.json`, made by `make export`) until a signed-in person presses "Refresh from BGG", after which it is read from D1 (`GET /api/collection`); the play log (who scored what) is Pages Functions in `functions/` backed by a Cloudflare D1 database. The FastAPI app is for local use and has no play log. See `DEPLOY.md`.

## Commands

### Running the app
```bash
# Set up environment
python -m venv venv && source venv/bin/activate
pip install -r requirements.txt

# Configure BGG username
echo "BGG_USERNAME=yourusername" > .env

# Start the server (serves frontend at http://localhost:8000)
uvicorn app.main:app --reload
```

### Testing
```bash
# Run all tests
pytest

# Run a single test file
pytest tests/unit/test_db_storage.py

# Run a single test
pytest tests/unit/test_db_storage.py::TestGameFiltering::test_filter_by_mechanics

# Run by marker
pytest -m unit
pytest -m integration
```

### Play log (Cloudflare Pages Functions + D1)
```bash
npm install                      # Wrangler and jose
cp .dev.vars.example .dev.vars   # local stand-in for sign-in
make dev-pages                   # static site + Functions + local D1 on :8788
make test-js                     # frontend logic and API tests (node --test)
```

### Docker
```bash
docker build -t cardboard-cabinet .
docker run -p 8000:8000 -e BGG_USERNAME=yourusername cardboard-cabinet
```

## Architecture

### Data Flow
1. `POST /api/refresh` triggers `app/bgg.py` to fetch the user's BGG collection
2. Games are saved to SQLite via `app/db_storage.py`
3. `GET /api/games` and `GET /api/facets` query the database and return filtered results
4. The frontend (`frontend/app.js`) fetches from the API and renders the UI

### Backend (`app/`)
- **`main.py`** — FastAPI app, all route handlers, filter matching logic (`matches_filters()`), facet aggregation (`make_facets()`) with bucketing for time/weight/player counts
- **`bgg.py`** — BGG XML API integration; parallel chunk fetching (20 games/chunk, 5 concurrent), polls on 202 responses
- **`db_storage.py`** — Database operations: `init_db()`, `save_games()` (full replace), `load_games()`, `get_games_filtered()` (SQLAlchemy query builder with joins)
- **`db_models.py`** — SQLAlchemy ORM: `GameDB` + 5 relationship tables (mechanics, categories, designers, artists, publishers) using composite PKs
- **`models.py`** — Pydantic models: `Game`, `Facets`, `RefreshResponse`
- **`database.py`** — SQLAlchemy engine/session setup, SQLite at `data/games.db`
- **`storage.py`** — Legacy JSON cache (superseded by database, kept for reference)

### Frontend (`frontend/`)
Vanilla JS, no build step. `app.js` calls the REST API, handles filtering/search client-side state, and toggles between tile and list views.

### Play log
- **`functions/api/`** — Pages Functions (file-based routes). Reads are public; `functions/api/edit/_middleware.js` requires a verified Cloudflare Access identity for everything under `/api/edit/`
- **`server/`** — Code shared by the Functions, kept outside `functions/` so it is not routed: `auth.js`, `validate.js` (pure), `db.js` (all SQL), `http.js`, `config.js` (`PUBLIC_READS`), `bgg.js` (BoardGameGeek reader, a port of `app/bgg.py`)
- **`migrations/`** — D1 schema. Apply with `npx wrangler d1 migrations apply DB --local` or `--remote`
- **`frontend/plays-core.js`** (pure logic), **`plays-api.js`** (fetch), **`plays-ui.js`** (screens)
- Writes must fail closed: never return data or accept a change under `/api/edit/` without `context.data.user`
- Public endpoints never return `logged_by` or any email address
- Refresh is three calls under `/api/edit/refresh/` (`start`, `details` in groups of 15 ids, `finish`) so no single call makes many outgoing requests; it builds a draft and swaps it in only at `finish`

### Tests (`tests/`)
- `tests/js/` — `node --test`. `*.test.js` cover frontend logic; `*.test.mjs` cover the Functions against `tests/js/helpers/fake-d1.mjs`, a D1 stand-in over `node:sqlite` that applies the real migrations
- `tests/unit/` — Uses in-memory SQLite; tests models and storage operations in isolation
- `tests/integration/` — Uses FastAPI `TestClient` with dependency overrides to inject a test database

### Key Design Decisions
- **Full replace on refresh**: `save_games()` deletes all rows before inserting new data
- **Filtering**: Complex filters happen in SQL (`get_games_filtered()`); facet counts happen in Python (`make_facets()`) after loading all games
- **Bucketing**: Playing time and weight are bucketed into display labels in `make_facets()` and `util.py`
- **BGG API**: Fetches collection IDs first, then games in parallel chunks; falls back to sequential if parallel fails
