// Pure logic for the play log: no DOM, no network. Loaded in the browser as
// window.PlaysCore and in tests via require().
(function () {
  const EXPANSION_CATEGORY = "Expansion for Base-game";
  const byName = (a, b) => String(a.name || "").localeCompare(String(b.name || ""), undefined, { sensitivity: "base" });

  // ── Expansions ───────────────────────────────────────────────────────────

  const hasLinks = (game) => Array.isArray(game.expands) && game.expands.length > 0;

  // BGG's category marks an expansion even when its link lookup failed at
  // export time and `expands` came back empty.
  function isExpansion(game) {
    if (!game) return false;
    return hasLinks(game) || (game.categories || []).includes(EXPANSION_CATEGORY);
  }

  // Owned expansions to offer for a base game: those linked to it, plus any
  // expansion with no link data at all (we cannot tell what it belongs to, so
  // it is offered everywhere rather than nowhere).
  function expansionsFor(games, baseId) {
    return (games || [])
      .filter((g) => g.id !== baseId && isExpansion(g) && (hasLinks(g) ? g.expands.includes(baseId) : true))
      .sort(byName);
  }

  function baseGamesFor(games, expansion) {
    const ids = new Set((expansion && expansion.expands) || []);
    return (games || []).filter((g) => ids.has(g.id)).sort(byName);
  }

  // ── Scores and winners ───────────────────────────────────────────────────

  // What someone typed in a score box. Empty means "no score".
  function parseScore(text) {
    const t = String(text == null ? "" : text).trim().replace(",", ".");
    if (t === "") return { ok: true, value: null };
    if (!/^-?(\d+\.?\d*|\.\d+)$/.test(t)) return { ok: false };
    const value = Number(t);
    return Number.isFinite(value) ? { ok: true, value } : { ok: false };
  }

  function formatScore(score) {
    return score === null || score === undefined ? "–" : String(Number(score));
  }

  // Player ids holding the highest score; empty when nobody has a score.
  function suggestWinners(lines) {
    const scored = (lines || []).filter((l) => typeof l.score === "number" && Number.isFinite(l.score));
    if (!scored.length) return new Set();
    const best = Math.max(...scored.map((l) => l.score));
    return new Set(scored.filter((l) => l.score === best).map((l) => l.player_id));
  }

  // ── Tallies ──────────────────────────────────────────────────────────────

  function filterPlays(plays, { gameId, playerId } = {}) {
    return (plays || []).filter((p) => {
      if (gameId != null && p.game_id !== gameId) return false;
      if (playerId != null && !p.players.some((l) => l.player_id === playerId)) return false;
      return true;
    });
  }

  function gameRecord(plays, gameId, players) {
    const mine = filterPlays(plays, { gameId });
    if (!mine.length) return null;
    const wins = (players || [])
      .filter((p) => p.is_regular && p.is_active !== false)
      .map((p) => ({
        player_id: p.id,
        name: p.name,
        wins: mine.filter((play) => play.players.some((l) => l.player_id === p.id && l.is_winner)).length,
      }));
    const last = mine.map((p) => p.played_at).sort().pop();
    return { plays: mine.length, wins, last };
  }

  function formatRecord(record, formatDate) {
    const parts = [record.plays === 1 ? "1 play" : `${record.plays} plays`];
    if (record.wins.length) parts.push(record.wins.map((w) => `${w.name} ${w.wins}`).join(" – "));
    parts.push("last " + formatDate(record.last));
    return parts.join(" · ");
  }

  function standings(plays, players) {
    const names = new Map((players || []).map((p) => [p.id, p.name]));
    const rows = new Map();
    for (const play of plays || []) {
      for (const l of play.players) {
        if (!rows.has(l.player_id)) {
          rows.set(l.player_id, {
            player_id: l.player_id,
            name: names.has(l.player_id) ? names.get(l.player_id) : "Unknown player",
            plays: 0,
            wins: 0,
          });
        }
        const row = rows.get(l.player_id);
        row.plays += 1;
        if (l.is_winner) row.wins += 1;
      }
    }
    return [...rows.values()].sort((a, b) => b.wins - a.wins || b.plays - a.plays || byName(a, b));
  }

  // Every play both took part in, whoever else was at the table.
  function headToHead(plays, aId, bId) {
    const out = { games: 0, aWins: 0, bWins: 0, ties: 0 };
    for (const play of plays || []) {
      const a = play.players.find((l) => l.player_id === aId);
      const b = play.players.find((l) => l.player_id === bId);
      if (!a || !b) continue;
      out.games += 1;
      if (a.is_winner && !b.is_winner) out.aWins += 1;
      else if (b.is_winner && !a.is_winner) out.bWins += 1;
      else out.ties += 1;
    }
    return out;
  }

  // ── Dates (for <input type="datetime-local">, in the viewer's time zone) ──

  const pad = (n) => String(n).padStart(2, "0");

  function toLocalInput(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) return "";
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fromLocalInput(text) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(String(text || ""))) return null;
    const d = new Date(text);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }

  const api = {
    isExpansion, expansionsFor, baseGamesFor,
    parseScore, formatScore, suggestWinners,
    filterPlays, gameRecord, formatRecord, standings, headToHead,
    toLocalInput, fromLocalInput,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (typeof window !== "undefined") window.PlaysCore = api;
})();
