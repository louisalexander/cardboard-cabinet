# Deploying Cardboard Cabinet to Cloudflare Pages

The deployed site has two parts:

- **The collection** starts as a static file: Cloudflare serves `frontend/`,
  and the browser reads `frontend/data/games.json`. Once someone presses
  **🔄 Refresh from BGG**, the site reads the refreshed copy from the database
  instead.
- **The play log** is a small API: Pages Functions in `functions/`, backed by
  one Cloudflare D1 database. The whole site sits behind a Cloudflare Access
  sign-in, and the Functions check that sign-in again before any change.

> **Before the first deploy from this version:** do the one-time play-log
> setup below. `wrangler.jsonc` ships with a placeholder database id
> (`SET-AT-ROLLOUT`), and `make deploy` will not work until step 1 replaces it.

## Update the collection data

Sign in on the site and press **🔄 Refresh from BGG**. It takes about a
minute. The site reads your collection from BoardGameGeek, saves it in the
D1 database, and shows it to everyone from then on. If the refresh fails
part-way, the collection stays as it was.

This needs the one-time setup in step 4 below.

`make export` still works and rewrites `frontend/data/games.json`, but that
file is only used until the first refresh. After that the database copy
wins, so a new export changes nothing on the site.

Refreshing never touches the play log.

## Deploy

```bash
npm install                        # one-time: installs Wrangler
npx wrangler login                 # one-time
make deploy                        # = wrangler pages deploy (reads wrangler.jsonc)
```

`wrangler.jsonc` names the Pages project, the output directory (`frontend`)
and the D1 database. Deploying from the Cloudflare dashboard's Git
integration also works: no build command, output directory `frontend`.

## One-time setup for the play log

### 1. Create the database

```bash
npx wrangler d1 create cardboard-cabinet-plays
```

Copy the `database_id` it prints into `wrangler.jsonc` (replacing
`SET-AT-ROLLOUT`), then create the tables:

```bash
npx wrangler d1 migrations apply DB --remote
```

Run that same command after any future change under `migrations/`.

### 2. Require sign-in for changes

In the Cloudflare dashboard, go to **Zero Trust → Access → Applications**
and add a **Self-hosted** application:

- **Public hostname:** `cardboard-cabinet.pages.dev`, with no path, so the
  whole site asks for sign-in
- **Identity providers:** Google only
- **Policy:** action *Allow*, include *Emails*, listing each Google address
  that may use the site

This is how the site is set up today: nobody sees the collection or the play
log without signing in. To let anyone browse and only require sign-in for
changes, set the application's **path** to `api/edit` instead (not yet tried
on a `pages.dev` address).

Access covers only the main address. Each deployment also gets its own
`<hash>.cardboard-cabinet.pages.dev` address that Access does not cover; the
collection and play log can be read there by anyone who has the link, though
changes are still refused. Set `PUBLIC_READS` to `false` in
`server/config.js` to close the play log there too.

After saving, open the application's overview and copy its **Application
Audience (AUD) tag**.

### 3. Tell the site how to check the sign-in

The Functions verify Access's signed token themselves on every change, so
they need your team domain and the application's audience tag. These are
stored as secrets, outside the repository:

```bash
npx wrangler pages secret put ACCESS_TEAM_DOMAIN   # https://<your-team>.cloudflareaccess.com
npx wrangler pages secret put ACCESS_AUD           # the AUD tag from step 2
```

Then `make deploy`.

If either secret is missing or wrong, changes are refused with "Sign in
required". Nothing is ever opened up by a misconfiguration.

### 4. Let the site refresh the collection

**🔄 Refresh from BGG** reads the collection of one BoardGameGeek account.
Store that account as secrets, then deploy:

```bash
npx wrangler d1 migrations apply DB --remote   # adds the collection tables
npx wrangler pages secret put BGG_USERNAME
npx wrangler pages secret put BGG_PASSWORD     # only needed for a private collection
make deploy
```

Without `BGG_USERNAME` the button reports that no BoardGameGeek account is
set up, and the site keeps showing the shipped file.

### 5. First use

Open the site, choose **Sign in to log plays**, and sign in with Google.
Open **📒 Play log**, add the people who play under **Players**, and tick
*regular* for those who should be filled in automatically.

## Day to day

- **Let someone else log plays:** add their Google address to the Access
  policy. Remove it to take access away.
- **Recover from a mistake:** D1 keeps point-in-time history. See
  `npx wrangler d1 time-travel --help`.

## Local development

```bash
cp .dev.vars.example .dev.vars     # a stand-in identity; only honoured on localhost
npx wrangler d1 migrations apply DB --local
make dev-pages                     # static files + Functions + a local D1, on :8788
```

Access cannot run locally, so `DEV_IDENTITY_EMAIL` in `.dev.vars` stands in
for a signed-in person. Remove the line to see the site as a visitor does.
The local database lives under `.wrangler/` and is separate from production.

`make dev` (the FastAPI app) still works for the collection, but it has no
play log; the play controls simply do not appear there.

## Notes

- "🔄 Refresh from BGG" appears only when you are signed in. One refresh makes
  about 260 requests to BoardGameGeek for 130 games, in groups of 15 games.
- To go back to the shipped `games.json`, empty the `collection_games` table.
