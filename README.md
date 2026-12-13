# 🎲 Cardboard Cabinet

> **Your personal board game collection, beautifully organized and instantly searchable**

[![Python](https://img.shields.io/badge/Python-3.11+-blue.svg)](https://python.org)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115-green.svg)](https://fastapi.tiangolo.com)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](#-license)

Cardboard Cabinet turns your BoardGameGeek collection into an interactive, filterable dashboard. Browse your shelf, slice it by mechanics, player count, or complexity — and when nobody can decide, run a bracket showdown to crown tonight's game.

## 🧭 How it works

The project has two halves that share the same data model:

| | Static site (what gets deployed) | FastAPI app (local / Docker) |
|---|---|---|
| **Data source** | `frontend/data/games.json`, fetched in the browser | SQLite at `data/games.db` |
| **Filtering** | Client-side in `frontend/data.js` | SQL in `app/db_storage.py` |
| **Refreshing** | **🔄 Refresh from BGG** when signed in (saved to D1), or `make export` + deploy before the first refresh | `POST /api/refresh` (button in the UI) |
| **Hosting** | Cloudflare Pages | `uvicorn` on port 8000 |
| **Play log** | Pages Functions + Cloudflare D1 | not available |

```
BGG XML API ──> app/bgg.py ──┬──> SQLite (data/games.db) ──> FastAPI ──> frontend
                             └──> frontend/data/games.json ──────────────> frontend (static)
```

The frontend is identical in both modes; only the data source differs. `tests/js/data.test.js` covers the client-side query and facet engine so it stays in step with the backend's filter semantics.

## ✨ Features

### 🎯 **Collection management**
- **Automatic sync**: Pull your entire BGG collection in one command
- **Complexity hydration**: Weights are backfilled from BGG's dynamic info API
- **Private ratings**: Optional BGG login to read ratings on private collections

### 🔍 **Search & filtering**
- **Instant search**: Find games by name as you type
- **Multi-dimensional filters**: Mechanics, categories, designers, artists, publishers
- **Numeric ranges**: Year, player count, play time, complexity, and rating
- **Smart combinations**: Mix and match any set of filters

### 🎲 **"What should we play?"**
- **Set tonight's situation**: Players, time available, and brainpower in a few taps
- **Single-elimination bracket**: Pick this-or-that until one game is left standing
- **Crown a champion**: Ends with one game, not another long list

### 📊 **Dual view modes**
- **Tile view**: Card-based layout with game thumbnails
- **List view**: Table view with sortable columns
- **Seamless switching**: Toggle between views instantly

### 🎨 **Interactive elements**
- **Clickable game names**: Direct links to BGG pages
- **Clickable mechanics & categories**: Filter by them instantly
- **Sortable columns**: Sort by any attribute in list view

### 🚀 **Performance & UX**
- **Responsive design**: Works on desktop and mobile (including iOS Safari)
- **Dark theme**: Easy on the eyes during long gaming sessions
- **Zero build step**: Plain HTML/CSS/JS, no bundler

## 🚀 Quick start

### Prerequisites
- Python 3.11 or higher
- A BoardGameGeek account
- Node.js (only for the JS tests)

### Installation

1. **Clone the repository**
   ```bash
   git clone https://github.com/louisalexander/cardboard-cabinet.git
   cd cardboard-cabinet
   ```

2. **Install dependencies** (creates `.venv` and installs everything)
   ```bash
   make install
   ```

   <details>
   <summary>Without <code>make</code></summary>

   ```bash
   python3 -m venv .venv
   source .venv/bin/activate   # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   ```
   </details>

3. **Configure your BGG username**
   ```bash
   echo "BGG_USERNAME=your_bgg_username" > .env
   ```

4. **Run the application**
   ```bash
   make dev            # or: uvicorn app.main:app --reload
   ```

5. **Open your browser**
   Navigate to [http://127.0.0.1:8000](http://127.0.0.1:8000)

### First sync

The app starts with an empty shelf. Populate it either way:

```bash
make export     # writes frontend/data/games.json (what the site reads)
```

…or click **🔄 Refresh from BGG** in the running app, which calls `POST /api/refresh` and fills the SQLite database. Both read `BGG_USERNAME` from `.env`. Large collections take a minute or two on first sync.

> On the deployed site, **🔄 Refresh from BGG** appears once you sign in. It reads the collection from BoardGameGeek into the D1 database; see `DEPLOY.md`.

## 🎮 How to use

### Discovering games
- **Browse by mechanics**: Click mechanics in the tag cloud to filter by them
- **Filter by categories**: Select categories to narrow the shelf
- **Search by name**: Use the search bar for instant results
- **Set criteria**: Numeric filters for year, players, time, complexity, and rating

### Deciding what to play
1. Click **🎲 What should we play?**
2. Set the number of players, time available, and brainpower (light / medium / heavy)
3. Pick a winner from each pair until a champion is crowned

### View modes
- **Tile view**: Good for browsing and discovering visually
- **List view**: Good for comparing and sorting by a specific attribute
- **Toggle**: Use the **List view** / **Tile view** button

## 🏗️ Architecture

### Backend (`app/`)
- **`main.py`** — FastAPI routes, facet aggregation with bucketing for time/weight/player counts
- **`bgg.py`** — BGG XML API integration; parallel chunk fetching (20 games/chunk, 5 concurrent), polls on 202 responses
- **`db_storage.py`** — `init_db()`, `save_games()` (full replace), `load_games()`, `get_games_filtered()`
- **`db_models.py`** — SQLAlchemy ORM: `GameDB` plus relationship tables for mechanics, categories, designers, artists, publishers
- **`models.py`** — Pydantic models: `Game`, `Facets`, `RefreshResponse`
- **`database.py`** — Engine/session setup; SQLite at `data/games.db`
- **`storage.py`** — Legacy JSON cache, superseded by the database and kept for reference

### Frontend (`frontend/`)
- **`index.html` / `styles.css`** — Markup and the dark theme
- **`app.js`** — UI state, rendering, filtering, view toggling
- **`data.js`** — Client-side query + facet engine over `data/games.json`
- **`showdown.js`** — Bracket seeding and the "What should we play?" flow
- **`plays-core.js`** — Play-log logic with no DOM: winners, standings, head-to-head, expansions
- **`plays-api.js`** — Calls to the play-log API
- **`plays-ui.js`** — Records on game tiles, the log form, history and player management

### Play log (`functions/`, `server/`, `migrations/`)
- **`functions/api/`** — Cloudflare Pages Functions. `GET /api/players`, `GET /api/plays` and `GET /api/collection` are public; everything under `/api/edit/` requires sign-in
- **`server/`** — Shared code for the Functions: `auth.js` (Cloudflare Access token check), `validate.js`, `db.js` (all SQL), `http.js`, `bgg.js` (reads a collection from BoardGameGeek)
- **`migrations/`** — D1 schema: players, plays, per-player score lines, expansions used, and the refreshed collection

### Scripts (`scripts/`)
- **`export_collection.py`** — Fetches the collection and writes deterministic, name-sorted `frontend/data/games.json`

## 📡 API endpoints

Available when running the FastAPI app. The deployed static site does not use them.

- `GET /api/games` — Retrieve games with optional filters
- `GET /api/facets` — Available filter options and counts
- `POST /api/refresh` — Sync the collection from BGG into SQLite

### Filter parameters

All parameters are optional and can be combined. List parameters are comma-separated.

| Parameter | Type | Description | Example |
|-----------|------|-------------|---------|
| `mechanics` | List | Game mechanics | `mechanics=Deck Building,Worker Placement` |
| `categories` | List | Game categories | `categories=Strategy,Fantasy` |
| `designers` | List | Game designers | `designers=Uwe Rosenberg` |
| `artists` | List | Game artists | `artists=Klemens Franz` |
| `publishers` | List | Publishers | `publishers=Stonemaier Games` |
| `year_min` | Number | Minimum year published | `year_min=2010` |
| `year_max` | Number | Maximum year published | `year_max=2023` |
| `players` | Number | Supports exactly this player count | `players=4` |
| `players_min` | Number | Minimum supported players | `players_min=2` |
| `players_max` | Number | Maximum supported players | `players_max=6` |
| `time_max` | Number | Maximum play time (minutes) | `time_max=90` |
| `weight_min` | Number | Minimum complexity | `weight_min=2.5` |
| `weight_max` | Number | Maximum complexity | `weight_max=3.25` |
| `rating_min` | Number | Minimum rating | `rating_min=7.5` |
| `search` | String | Name search | `search=pandemic` |

## 🛠️ Make targets

`make` on its own prints the full list. The ones you'll use most:

| Target | Does |
|---|---|
| `make install` | Create `.venv` and install runtime + dev dependencies |
| `make dev` | Run uvicorn with `--reload` (override with `PORT=9000`) |
| `make test` | Run the Python test suite |
| `make test-js` | Run the JavaScript tests (frontend logic and the play-log API) with Node's test runner |
| `make dev-pages` | Serve the site as Cloudflare does: static files, Functions and a local D1 database |
| `make check` | `black --check` + `flake8`, no writes |
| `make format` | Auto-format `app/` and `tests/` with black |
| `make export` | Refresh `frontend/data/games.json` from BGG |
| `make db-reset` | Delete `data/games.db` and recreate an empty schema |
| `make deploy` | Deploy `frontend/` and `functions/` to Cloudflare Pages via Wrangler |

## 🧪 Testing

```bash
make test                # everything
make test-unit           # tests marked 'unit'
make test-integration    # tests marked 'integration'
make test-js             # JavaScript tests (Node 22.13+)
make test-coverage       # HTML coverage report in htmlcov/

# A single file or test node
make test-file FILE=tests/unit/test_db_storage.py
make test-file FILE=tests/unit/test_db_storage.py::TestGameFiltering::test_filter_by_mechanics
```

Markers: `unit`, `integration`, `slow`, and `live` (hits the real BGG API — needs network and credentials).

## 🌐 Deployment

### Cloudflare Pages (how this is actually deployed)

The collection is static: Cloudflare serves `frontend/` and the browser reads `frontend/data/games.json`. The play log is a small API (Pages Functions in `functions/`) backed by a Cloudflare D1 database, with changes restricted by Cloudflare Access. See **[DEPLOY.md](DEPLOY.md)** for the full walkthrough, including the one-time database and sign-in setup.

```bash
make export     # refresh the data, then commit it
make deploy     # npx wrangler pages deploy
```

Git integration works too — point a Pages project at this repo with an empty build command and `frontend` as the output directory, and every push to `main` deploys.

### Docker (runs the full FastAPI app)

```bash
make docker-build
make docker-run                        # reads .env
make docker-run BGG_USERNAME=you BGG_PASSWORD=secret
```

<details>
<summary>Without <code>make</code></summary>

```bash
docker build -t cardboard-cabinet .
docker run -p 8000:8000 -e BGG_USERNAME=your_username cardboard-cabinet
```
</details>

Compose, if you want the database to persist:

```yaml
services:
  cardboard-cabinet:
    build: .
    ports:
      - "8000:8000"
    environment:
      - BGG_USERNAME=your_username
    volumes:
      - ./data:/app/data
```

## 🔧 Configuration

### Environment variables

Read from `.env` (git-ignored) or the process environment.

| Variable | Required | Purpose |
|---|---|---|
| `BGG_USERNAME` | Yes | The BGG account whose collection is fetched |
| `BGG_PASSWORD` | No | Log in to BGG so private collections and personal ratings are visible |

### Customization
- **Database location**: `app/database.py`
- **Fetch concurrency and polling**: `app/bgg.py`
- **Exported JSON path**: `scripts/export_collection.py`
- **UI theme**: `frontend/styles.css`

## 🐛 Troubleshooting

**"BGG_USERNAME not configured"**
`.env` is missing or has no `BGG_USERNAME`. Create it with `echo "BGG_USERNAME=you" > .env` and restart the server.

**Refresh fails or hangs**
BGG queues large collection requests and answers `202` until they're ready — `app/bgg.py` polls for this, but a busy BGG can still time out. Check the username is right and try again later.

**Complexity (weight) is empty**
Weights come from a second BGG endpoint. If they're missing, re-run the sync; a partial fetch leaves them null.

**Deployed site shows an old collection**
The static site only knows what was last exported. Run `make export`, commit `frontend/data/games.json`, and redeploy.

**Filters return nothing**
Clear all filters and confirm the collection loaded at all — the results line reads "X of Y games".

## 📝 Roadmap

- [ ] **Play tracking**: Log sessions, and surface "haven't played in a while"
- [ ] **Collection analytics**: Insights and statistics over the shelf
- [ ] **Wishlist integration**: Sync BGG wishlist items
- [ ] **Export options**: CSV and PDF alongside JSON
- [ ] **Automated exports**: Scheduled refresh of `games.json` instead of a manual `make export`

## 🤝 Contributing

1. **Fork the repository**
2. **Create a feature branch**: `git checkout -b feature/amazing-feature`
3. **Make your changes**
4. **Verify**: `make check && make test && make test-js`
5. **Submit a pull request**

## 📄 License

MIT.

## 🙏 Acknowledgments

- **BoardGameGeek**: For providing the XML API
- **FastAPI**: For the Python web framework
- **Board game community**: For inspiration and feedback

## 📞 Support

- **GitHub Issues**: [Report bugs or request features](https://github.com/louisalexander/cardboard-cabinet/issues)

---

<div align="center">

**Made with ❤️ for board game enthusiasts everywhere**

</div>
