// Reads a collection from BoardGameGeek. A port of app/bgg.py for the
// Functions runtime, which has no XML parser: the collection document is
// regular enough to read with patterns.

const SITE = "https://boardgamegeek.com";
const COLLECTION = SITE + "/xmlapi2/collection";
const GEEKITEMS = SITE + "/api/geekitems";
const DYNAMICINFO = "https://api.geekdo.com/api/dynamicinfo";
const USER_AGENT = "cardboard-cabinet/1.0";
const MAX_POLLS = 20; // BGG answers 202 while it prepares a collection
const CONCURRENT = 5;

const fail = (message) => ({ status: 502, message });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ── Parsing (pure) ─────────────────────────────────────────────────────────

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decode(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ref) => {
    if (ref[0] !== "#") return NAMED[ref.toLowerCase()] ?? whole;
    const code = ref[1].toLowerCase() === "x" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

// Text of the first <tag>…</tag> in a fragment, or null.
function childText(xml, tag) {
  const m = new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + tag + ">").exec(xml);
  const text = m ? decode(m[1]).trim() : "";
  return text || null;
}

// Value of an attribute on the first <tag …> in a fragment, or null.
function attr(xml, tag, name) {
  const open = new RegExp("<" + tag + "\\s([^>]*)>").exec(xml);
  if (!open) return null;
  const m = new RegExp('(?:^|\\s)' + name + '="([^"]*)"').exec(open[1]);
  return m ? decode(m[1]) : null;
}

// A positive number, or null for missing, zero, "N/A" and anything else.
function positive(raw) {
  const n = Number(raw);
  return raw !== null && raw !== "" && Number.isFinite(n) && n > 0 ? n : null;
}

const wholeNumber = (raw) => {
  const n = positive(raw);
  return n === null ? null : Math.trunc(n);
};

// Every game in a collection document, in document order, first copy only.
export function parseCollection(xml) {
  const games = [];
  const seen = new Set();
  const items = String(xml).matchAll(/<item\s([^>]*)>([\s\S]*?)<\/item>/g);
  for (const [, attrs, body] of items) {
    const id = Number((/(?:^|\s)objectid="(\d+)"/.exec(attrs) || [])[1]);
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    games.push({
      id,
      name: childText(body, "name") || "Game " + id,
      year: wholeNumber(childText(body, "yearpublished")),
      image: childText(body, "image"),
      thumbnail: childText(body, "thumbnail"),
      min_players: wholeNumber(attr(body, "stats", "minplayers")),
      max_players: wholeNumber(attr(body, "stats", "maxplayers")),
      playing_time: wholeNumber(attr(body, "stats", "playingtime")),
      weight: null,
      avg_rating: positive(attr(body, "average", "value")),
      bayes_rating: positive(attr(body, "bayesaverage", "value")),
      my_rating: positive(attr(body, "rating", "value")),
      mechanics: [], categories: [], designers: [], artists: [], publishers: [], expands: [],
    });
  }
  return games;
}

// Mechanics, people and expansion targets from a geekitems payload.
export function parseLinks(payload) {
  const item = (payload && payload.item) || {};
  const links = item.links || {};
  const names = (key) => (Array.isArray(links[key]) ? links[key] : []).map((e) => e && e.name).filter((n) => typeof n === "string" && n);
  const expands = (Array.isArray(links.expandsboardgame) ? links.expandsboardgame : [])
    .map((e) => Number(e && e.objectid))
    .filter((n) => Number.isInteger(n) && n > 0);
  return {
    mechanics: names("boardgamemechanic"),
    categories: names("boardgamecategory"),
    designers: names("boardgamedesigner"),
    artists: names("boardgameartist"),
    publishers: names("boardgamepublisher"),
    expands,
    image: typeof item.imageurl === "string" && item.imageurl ? item.imageurl : null,
    thumbnail: (item.images && typeof item.images.thumb === "string" && item.images.thumb) || null,
  };
}

// Community weight from a dynamicinfo payload; null when nobody has voted.
export function parseWeight(payload) {
  const stats = (payload && payload.item && payload.item.stats) || {};
  return positive(stats.avgweight ?? null);
}

// A Cookie request header built from Set-Cookie response headers.
export function cookieHeader(setCookies) {
  return setCookies
    .map((line) => String(line).split(";")[0].trim())
    .filter((pair) => pair.includes("=") && !/=deleted$/i.test(pair) && !pair.endsWith("="))
    .join("; ");
}

// ── Requests ───────────────────────────────────────────────────────────────

async function login(username, password) {
  const r = await fetch(SITE + "/login/api/v1", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": USER_AGENT },
    body: JSON.stringify({ credentials: { username, password } }),
  });
  if (r.status === 400 || r.status === 401) throw fail("Invalid BGG username or password.");
  if (!r.ok) throw fail("BoardGameGeek sign-in failed (HTTP " + r.status + ").");
  const cookies = cookieHeader(r.headers.getSetCookie());
  if (!/(?:^|; )SessionID=/.test(cookies)) throw fail("BoardGameGeek sign-in returned no session.");
  return cookies;
}

// The owned games of `username`, without mechanics or weight (see fetchDetails).
export async function fetchCollection(username, password) {
  const headers = { "User-Agent": USER_AGENT };
  if (password) headers.Cookie = await login(username, password);
  const url = COLLECTION + "?" + new URLSearchParams({ username, own: "1", stats: "1" });

  for (let attempt = 0; attempt < MAX_POLLS; attempt++) {
    const r = await fetch(url, { headers });
    if (r.status === 202) {
      await sleep(1000);
      continue;
    }
    if (r.status === 401) throw fail("BoardGameGeek refused access to the collection. Check the BGG password.");
    if (r.status === 404) throw fail("BoardGameGeek does not know that username.");
    if (r.status === 429) throw fail("BoardGameGeek rate limit reached. Try again in a few minutes.");
    if (!r.ok) throw fail("BoardGameGeek is unavailable (HTTP " + r.status + "). Try again in a few minutes.");
    const games = parseCollection(await r.text());
    if (!games.length) throw fail("BoardGameGeek returned no games for this account.");
    return games;
  }
  throw fail("BoardGameGeek is still preparing the collection. Try again in a minute.");
}

async function getJson(url) {
  const r = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" } });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}

// The game with mechanics, people, expansion targets and weight filled in.
// Throws if BoardGameGeek does not answer for it.
async function enrich(game) {
  const [links, info] = await Promise.all([
    getJson(GEEKITEMS + "?" + new URLSearchParams({ nosession: "1", objecttype: "thing", objectid: String(game.id) })),
    getJson(DYNAMICINFO + "?" + new URLSearchParams({ objectid: String(game.id), objecttype: "thing" })),
  ]);
  const { image, thumbnail, ...rest } = parseLinks(links);
  return { ...game, ...rest, image: game.image || image, thumbnail: game.thumbnail || thumbnail, weight: parseWeight(info) };
}

// Enriches a handful of games, a few at a time.
// Resolves { done: [game…], failed: [id…] }.
export async function fetchDetails(games) {
  const done = [];
  const failed = [];
  const queue = games.slice();
  const worker = async () => {
    for (let game = queue.shift(); game; game = queue.shift()) {
      try {
        done.push(await enrich(game));
      } catch (_) {
        failed.push(game.id);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENT, games.length) }, worker));
  const order = new Map(games.map((g, i) => [g.id, i]));
  done.sort((a, b) => order.get(a.id) - order.get(b.id));
  failed.sort((a, b) => order.get(a) - order.get(b));
  return { done, failed };
}
