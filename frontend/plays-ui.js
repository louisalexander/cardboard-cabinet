// The play log's screens: records on games, the log form, history,
// standings and player management. Loaded in the browser as window.PlaysUI.
// Pure logic lives in plays-core.js; network calls in plays-api.js.
(function () {
  if (typeof window === "undefined") return;
  const Core = window.PlaysCore;
  const Api = window.PlaysApi;

  // status: "loading" | "ok" | "absent" (no play log on this server) | "error"
  const state = { status: "loading", players: [], plays: [], email: null, games: [], rerender: function () {} };

  let view = null; // "log" | "history" | null
  let form = null; // the play being entered, while the log form is open
  let hist = { gameId: null, playerId: null, a: null, b: null, message: "", newName: "", newRegular: false, renaming: null, renameText: "", deleting: null };
  let opener = null; // element to give focus back to on close

  // ── Small helpers ────────────────────────────────────────────────────────

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  const $ = (id) => document.getElementById(id);
  const overlay = () => $("plays-overlay");
  const screen = () => $("plays-screen");
  const playerById = (id) => state.players.find((p) => p.id === id) || null;
  const playerName = (id) => (playerById(id) ? playerById(id).name : "Unknown player");
  const gameById = (id) => state.games.find((g) => g.id === id) || null;
  const signinUrl = () => "/api/edit/signin?return=" + encodeURIComponent(location.pathname + location.search);
  const canLog = () => state.status === "ok" && !!state.email;

  function sortPlays() {
    state.plays.sort((a, b) => (a.played_at < b.played_at ? 1 : a.played_at > b.played_at ? -1 : b.id - a.id));
  }
  function sortPlayers() {
    state.players.sort(
      (a, b) => Number(b.is_regular) - Number(a.is_regular) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
    );
  }

  function shortDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const opts = { month: "short", day: "numeric" };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = "numeric";
    return d.toLocaleDateString(undefined, opts);
  }
  function longDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return (
      d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) +
      " · " + d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    );
  }

  // ── Header and per-game pieces ───────────────────────────────────────────

  function setShown(id, shown) {
    const el = $(id);
    if (el) el.hidden = !shown;
  }

  function updateHeader() {
    const ok = state.status === "ok";
    setShown("plays-history", ok);
    setShown("plays-log", canLog());
    setShown("plays-signin", ok && !state.email);
    const link = $("plays-signin");
    if (link) link.setAttribute("href", signinUrl());
    const status = $("plays-status");
    if (status) {
      status.hidden = state.status !== "error";
      status.textContent = state.status === "error" ? "Play log unavailable" : "";
    }
  }

  // A short confirmation at the bottom of the screen. gameId adds a
  // "View log" button that opens that game's history.
  let toastTimer = null;
  function toast(text, gameId) {
    const el = $("toast");
    if (!el) return;
    el.innerHTML =
      "<span>" + esc(text) + "</span>" +
      (gameId == null ? "" : '<button type="button" data-toast-game-id="' + esc(gameId) + '">View log</button>');
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, 6000);
  }
  function hideToast() {
    const el = $("toast");
    if (!el) return;
    el.hidden = true;
    el.innerHTML = "";
  }

  // "Ark Nova · Her 92 – You 87"
  function playSummary(play) {
    const lines = play.players
      .map((l) => playerName(l.player_id) + (l.score === null || l.score === undefined ? (l.is_winner ? " ★" : "") : " " + Core.formatScore(l.score)))
      .join(" – ");
    return play.game_name + (lines ? " · " + lines : "");
  }

  // One line under a game: "6 plays · Her 4 – You 2 · last Nov 28".
  function recordHtml(game) {
    if (state.status !== "ok" || !game || Core.isExpansion(game)) return "";
    const record = Core.gameRecord(state.plays, game.id, state.players);
    if (!record) return "";
    return (
      '<button type="button" class="play-record" data-history-game-id="' + esc(game.id) + '"' +
      ' aria-label="Show plays of ' + esc(game.name) + '"><span aria-hidden="true">📒 </span>' + esc(Core.formatRecord(record, shortDate)) + "</button>"
    );
  }

  function logButtonHtml(game) {
    if (!canLog() || !game) return "";
    if (Core.isExpansion(game) && !Core.baseGamesFor(state.games, game).length) return "";
    return (
      '<button type="button" class="play-log-btn" data-log-game-id="' + esc(game.id) + '"' +
      ' aria-label="Log a play of ' + esc(game.name) + '">＋ Log play</button>'
    );
  }

  // ── Overlay plumbing ─────────────────────────────────────────────────────

  function showOverlay() {
    const ov = overlay();
    if (ov.hidden) opener = document.activeElement;
    ov.hidden = false;
    ov.scrollTop = 0;
    hideToast();
    if (window.syncModalState) window.syncModalState();
  }

  function close() {
    view = null;
    form = null;
    const ov = overlay();
    if (ov) ov.hidden = true;
    if (screen()) screen().innerHTML = "";
    if (window.syncModalState) window.syncModalState();
    if (opener && document.contains(opener) && opener.focus) opener.focus({ preventScroll: true });
    opener = null;
  }

  const focusTitle = () => {
    const h = screen().querySelector("#pl-title");
    if (h) h.focus({ preventScroll: true });
  };

  // What the person has entered, to tell an untouched form from a changed one.
  function snapshot() {
    return JSON.stringify([
      form.when, form.notes, form.newName,
      form.lines.map((l) => [l.player_id, l.scoreText, l.bad, l.is_winner]),
      Array.from(form.expansions.keys()).sort(),
    ]);
  }

  // Leave the log form: back to history if it was opened from there.
  function leaveLog() {
    if (form && form.returnTo === "history") {
      form = null;
      view = "history";
      renderHistory();
      focusTitle();
    } else {
      close();
    }
  }

  // Cancel, the corner X and Escape all come here. A form with changes asks
  // before it throws them away.
  function requestClose() {
    if (view !== "log" || !form) return close();
    if (form.saving) return;
    syncFromDom();
    if (snapshot() === form.initial) return leaveLog();
    form.confirm = "discard";
    renderLog();
    const keep = screen().querySelector("[data-act='confirm-no']");
    if (keep) keep.focus();
  }

  // ── The log form ─────────────────────────────────────────────────────────

  // game: a collection game or null (pick in the form). play: an existing
  // play to edit, or null. An expansion opens its base game with it ticked.
  function openLog(game, play, opts) {
    if (!canLog()) return;
    opts = opts || {};
    if (play) {
      form = {
        playId: play.id,
        game: { id: play.game_id, name: play.game_name },
        when: Core.toLocalInput(play.played_at),
        expansions: new Map(play.expansions.map((e) => [e.game_id, e.game_name])),
        lines: play.players.map((l) => ({
          player_id: l.player_id,
          scoreText: l.score === null || l.score === undefined ? "" : String(l.score),
          bad: false,
          is_winner: !!l.is_winner,
        })),
        winnersTouched: true,
        notes: play.notes || "",
      };
    } else {
      const ticked = new Map();
      if (game && Core.isExpansion(game)) {
        const base = Core.baseGamesFor(state.games, game)[0];
        if (!base) return;
        ticked.set(game.id, game.name);
        game = base;
      }
      form = {
        playId: null,
        game: game ? { id: game.id, name: game.name } : null,
        when: Core.toLocalInput(),
        expansions: ticked,
        lines: state.players
          .filter((p) => p.is_regular && p.is_active)
          .map((p) => ({ player_id: p.id, scoreText: "", bad: false, is_winner: false })),
        winnersTouched: false,
        notes: "",
      };
    }
    Object.assign(form, { errors: {}, message: "", expired: false, saving: false, search: "", newName: "", confirm: null, returnTo: opts.returnTo || null });
    form.initial = snapshot();
    view = "log";
    showOverlay();
    renderLog();
    overlay().scrollTop = 0;
    const first = screen().querySelector(form.game ? ".pl-score" : "#pl-game-search");
    if (first) first.focus();
    else focusTitle();
  }

  function expansionChoices() {
    if (!form.game) return [];
    const list = Core.expansionsFor(state.games, form.game.id)
      .filter((g) => g.id !== form.game.id)
      .map((g) => ({ id: g.id, name: g.name }));
    const known = new Set(list.map((e) => e.id));
    // An expansion logged earlier that has since left the collection.
    form.expansions.forEach((name, id) => {
      if (!known.has(id)) list.push({ id: id, name: name });
    });
    return list;
  }

  function gameResultsHtml(query) {
    const q = String(query || "").trim().toLowerCase();
    let picks;
    if (q) {
      picks = state.games
        .filter((g) => !Core.isExpansion(g) && String(g.name || "").toLowerCase().includes(q))
        .slice(0, 8);
    } else {
      // Nothing typed yet: offer the games played most recently.
      const seen = new Set();
      picks = [];
      for (const play of state.plays) {
        const g = gameById(play.game_id);
        if (g && !seen.has(g.id)) {
          seen.add(g.id);
          picks.push(g);
        }
        if (picks.length >= 6) break;
      }
    }
    if (!picks.length) {
      if (q) return '<p class="pl-hint">No games match.</p>';
      const n = state.games.filter((g) => !Core.isExpansion(g)).length;
      return '<p class="pl-hint">Type to search your ' + n + (n === 1 ? " game." : " games.") + "</p>";
    }
    return picks
      .map((g) => '<button type="button" class="pl-pick" data-act="pick-game" data-game-id="' + esc(g.id) + '">' + esc(g.name) + "</button>")
      .join("");
  }

  const fieldError = (key, id) =>
    form.errors[key] ? '<p class="pl-error"' + (id ? ' id="' + id + '"' : "") + ">" + esc(form.errors[key]) + "</p>" : "";

  function lineHtml(line, i) {
    const name = playerName(line.player_id);
    const err =
      form.errors["players[" + i + "].score"] || form.errors["players[" + i + "].player_id"] || form.errors["players[" + i + "]"];
    return (
      '<div class="pl-line" data-player-id="' + esc(line.player_id) + '">' +
      '<button type="button" class="pl-star' + (line.is_winner ? " on" : "") + '" data-act="winner" aria-pressed="' +
      (line.is_winner ? "true" : "false") + '" aria-label="' + esc(name) + ' won">★</button>' +
      '<span class="pl-name" title="' + esc(name) + '">' + esc(name) + "</span>" +
      '<input class="pl-score" type="number" step="any" placeholder="score" value="' + esc(line.scoreText) + '"' +
      ' aria-label="Score for ' + esc(name) + '"' + (err ? ' aria-invalid="true" aria-describedby="pl-err-' + i + '"' : "") + ">" +
      '<button type="button" class="pl-remove" data-act="remove-line" aria-label="Remove ' + esc(name) + '">✕</button>' +
      (err ? '<p class="pl-error" id="pl-err-' + i + '">' + esc(err) + "</p>" : "") +
      "</div>"
    );
  }

  function renderLog() {
    const f = form;
    const onForm = new Set(f.lines.map((l) => l.player_id));
    const addable = state.players.filter((p) => p.is_active && !onForm.has(p.id));
    const exps = expansionChoices();

    const gameField = f.game
      ? '<div class="pl-game"><strong>' + esc(f.game.name) + "</strong>" +
        (f.playId ? "" : ' <button type="button" class="pl-link" data-act="change-game">change</button>') + "</div>"
      : '<input id="pl-game-search" type="search" placeholder="Search your games…" autocomplete="off" value="' + esc(f.search) + '"' +
        (f.errors.game ? ' aria-invalid="true" aria-describedby="pl-err-game"' : "") + ">" +
        '<div id="pl-game-results" class="pl-picks">' + gameResultsHtml(f.search) + "</div>";

    const expField = exps.length
      ? '<fieldset class="pl-field"><legend>Expansions used</legend><div class="pl-checks">' +
        exps
          .map(
            (e) =>
              '<label class="pl-check"><input type="checkbox" data-exp-id="' + esc(e.id) + '" data-exp-name="' + esc(e.name) + '"' +
              (f.expansions.has(e.id) ? " checked" : "") + "> " + esc(e.name) + "</label>"
          )
          .join("") +
        "</div>" + fieldError("expansions") + "</fieldset>"
      : "";

    const message = f.expired
      ? 'Your sign-in expired. <a href="' + esc(signinUrl()) + '" target="_blank" rel="noopener">Sign in again</a>, then press Save.'
      : esc(f.message);

    // A score the browser rejects ("1e") has no readable value, so a rebuilt
    // input would come back empty. Keep those input elements as they are.
    const kept = new Map();
    screen().querySelectorAll(".pl-line").forEach((el) => {
      const input = el.querySelector(".pl-score");
      if (input && input.validity && input.validity.badInput) kept.set(el.getAttribute("data-player-id"), input);
    });

    let foot;
    if (f.confirm) {
      const del = f.confirm === "delete";
      foot =
        '<div class="pl-confirm"><span>' + (del ? "Delete this " + esc(f.game.name) + " play? This cannot be undone." : "Discard this play?") + "</span>" +
        '<button type="button" class="pl-danger" data-act="confirm-yes">' + (del ? "Delete" : "Discard") + "</button>" +
        '<button type="button" class="pl-primary" data-act="confirm-no">' + (del ? "Keep" : "Keep editing") + "</button></div>";
    } else {
      foot =
        '<div class="pl-actions">' +
        (f.playId ? '<button type="button" class="pl-danger" data-act="delete-play"' + (f.saving ? " disabled" : "") + ">Delete</button>" : "") +
        '<button type="button" data-act="close">Cancel</button>' +
        '<button type="submit" class="pl-primary"' + (f.saving ? " disabled" : "") + ">" + (f.saving ? "Saving…" : "Save") + "</button>" +
        "</div>";
    }

    screen().innerHTML =
      '<div class="pl-head"><h2 id="pl-title" tabindex="-1">' + (f.playId ? "Edit play" : "Log a play") + "</h2>" +
      '<button type="button" class="pl-x" data-act="close" aria-label="Close">✕</button></div>' +
      '<form id="pl-form" novalidate>' +
      '<div class="pl-field">' + (f.game ? '<span class="pl-label">Game</span>' : '<label for="pl-game-search">Game</label>') + gameField +
      fieldError("game", "pl-err-game") + fieldError("game_id") + fieldError("game_name") + "</div>" +
      '<div class="pl-field"><label for="pl-when">When</label>' +
      '<input id="pl-when" type="datetime-local" value="' + esc(f.when) + '">' + fieldError("played_at") + "</div>" +
      expField +
      '<div class="pl-field"><span class="pl-label" id="pl-players-label">Players <span class="pl-hint">★ marks who won</span></span>' +
      '<div id="pl-lines" role="group" aria-labelledby="pl-players-label">' + f.lines.map(lineHtml).join("") + "</div>" +
      (f.lines.length ? "" : '<p class="pl-hint">Add who played.</p>') + fieldError("players") +
      '<div class="pl-add">' +
      (addable.length
        ? '<select id="pl-add-existing" aria-label="Add a player"><option value="">+ add player</option>' +
          addable.map((p) => '<option value="' + esc(p.id) + '">' + esc(p.name) + "</option>").join("") + "</select>"
        : "") +
      '<input id="pl-add-name" type="text" maxlength="40" placeholder="new player name" autocomplete="off" aria-label="New player name" value="' + esc(f.newName) + '">' +
      '<button type="button" data-act="add-new">Add</button></div>' + fieldError("new_player") + "</div>" +
      '<div class="pl-field"><label for="pl-notes">Notes</label>' +
      '<textarea id="pl-notes" rows="3" maxlength="2000" placeholder="House rules, variants, anything unusual">' + esc(f.notes) + "</textarea>" +
      fieldError("notes") + "</div>" +
      '<div class="pl-foot"><p class="pl-msg" role="alert">' + message + "</p>" + foot + "</div></form>";

    kept.forEach((input, playerId) => {
      const fresh = screen().querySelector('.pl-line[data-player-id="' + playerId + '"] .pl-score');
      if (!fresh) return;
      ["aria-invalid", "aria-describedby"].forEach((a) => {
        if (fresh.hasAttribute(a)) input.setAttribute(a, fresh.getAttribute(a));
        else input.removeAttribute(a);
      });
      fresh.replaceWith(input);
    });
  }

  const focusFirstInvalid = () => {
    const bad = screen().querySelector('[aria-invalid="true"]');
    if (bad) bad.focus();
  };

  // Copy what is typed in the form back into `form` before any re-render.
  function syncFromDom() {
    const root = screen();
    const when = root.querySelector("#pl-when");
    if (when) form.when = when.value;
    const notes = root.querySelector("#pl-notes");
    if (notes) form.notes = notes.value;
    const search = root.querySelector("#pl-game-search");
    if (search) form.search = search.value;
    const newName = root.querySelector("#pl-add-name");
    if (newName) form.newName = newName.value;
    root.querySelectorAll(".pl-line").forEach((el) => {
      const line = form.lines.find((l) => String(l.player_id) === el.getAttribute("data-player-id"));
      const input = el.querySelector(".pl-score");
      if (!line || !input) return;
      line.scoreText = input.value;
      line.bad = !!(input.validity && input.validity.badInput);
    });
    const boxes = root.querySelectorAll("[data-exp-id]");
    if (boxes.length) {
      form.expansions = new Map();
      boxes.forEach((box) => {
        if (box.checked) form.expansions.set(Number(box.getAttribute("data-exp-id")), box.getAttribute("data-exp-name"));
      });
    }
  }

  function paintStars() {
    screen().querySelectorAll(".pl-line").forEach((el) => {
      const line = form.lines.find((l) => String(l.player_id) === el.getAttribute("data-player-id"));
      const star = el.querySelector(".pl-star");
      if (!line || !star) return;
      star.classList.toggle("on", line.is_winner);
      star.setAttribute("aria-pressed", line.is_winner ? "true" : "false");
    });
  }

  // Until someone touches a star, the highest score is marked the winner.
  function autoWinners() {
    if (form.winnersTouched) return;
    const scored = form.lines.map((l) => {
      const parsed = l.bad ? { ok: false } : Core.parseScore(l.scoreText);
      return { player_id: l.player_id, score: parsed.ok ? parsed.value : null };
    });
    const winners = Core.suggestWinners(scored);
    form.lines.forEach((l) => { l.is_winner = winners.has(l.player_id); });
    paintStars();
  }

  function addLine(playerId) {
    if (form.lines.some((l) => l.player_id === playerId)) return;
    form.lines.push({ player_id: playerId, scoreText: "", bad: false, is_winner: false });
  }

  async function addNewPlayer() {
    syncFromDom();
    const name = form.newName.trim();
    form.errors = {};
    if (!name) {
      form.errors.new_player = "Type a name, or pick someone from the list.";
      renderLog();
      return;
    }
    const existing = state.players.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      if (!existing.is_active) {
        form.errors.new_player = existing.name + " is retired. Restore them from the play log's Players list.";
      } else {
        addLine(existing.id);
        form.newName = "";
      }
      renderLog();
      return;
    }
    const res = await Api.savePlayer({ name: name });
    if (!form) return;
    syncFromDom(); // keep anything typed while the request was in flight
    if (res.ok) {
      state.players.push(res.data.player);
      sortPlayers();
      addLine(res.data.player.id);
      form.newName = "";
    } else if (res.status === 401) {
      form.expired = true;
    } else {
      form.errors.new_player = (res.fields && res.fields.name) || res.error;
    }
    renderLog();
    const next = screen().querySelector(".pl-line:last-child .pl-score");
    if (res.ok && next) next.focus();
  }

  async function save() {
    if (!form || form.saving) return; // a second tap while saving does nothing
    syncFromDom();
    const errors = {};
    if (!form.game) errors.game = "Choose a game";
    const playedAt = Core.fromLocalInput(form.when);
    if (!playedAt) errors.played_at = "Enter a date and time";
    if (!form.lines.length) errors.players = "Add at least one player";
    const lines = form.lines.map((l, i) => {
      const parsed = l.bad ? { ok: false } : Core.parseScore(l.scoreText);
      if (!parsed.ok) errors["players[" + i + "].score"] = "Enter a number, or leave it empty";
      return { player_id: l.player_id, score: parsed.ok ? parsed.value : null, is_winner: l.is_winner };
    });
    const count = Object.keys(errors).length;
    if (count) {
      form.errors = errors;
      form.message = count === 1 ? "1 thing to fix above." : count + " things to fix above.";
      form.expired = false;
      form.confirm = null;
      renderLog();
      focusFirstInvalid();
      return;
    }
    const body = {
      game_id: form.game.id,
      game_name: form.game.name,
      played_at: playedAt,
      notes: form.notes,
      expansions: Array.from(form.expansions, (pair) => ({ game_id: pair[0], game_name: pair[1] })),
      players: lines,
    };
    Object.assign(form, { saving: true, errors: {}, message: "", expired: false, confirm: null });
    renderLog();
    const res = await Api.savePlay(body, form.playId);
    if (!form) return; // closed while the request was in flight
    syncFromDom(); // keep anything typed while the request was in flight
    form.saving = false;
    if (res.ok) {
      const saved = res.data.play;
      state.plays = state.plays.filter((p) => p.id !== saved.id).concat([saved]);
      sortPlays();
      afterChange(form.returnTo, "Saved: " + playSummary(saved), saved.game_id);
      return;
    }
    // Keep everything typed; say what went wrong.
    if (res.status === 401) form.expired = true;
    else {
      form.errors = res.fields || {};
      form.message = res.error;
    }
    renderLog();
    focusFirstInvalid();
  }

  async function removePlay() {
    if (!form || !form.playId || form.saving) return;
    syncFromDom();
    form.saving = true;
    form.confirm = null;
    renderLog();
    const id = form.playId;
    const name = form.game.name;
    const res = await Api.deletePlay(id);
    if (!form) return;
    syncFromDom();
    form.saving = false;
    if (res.ok || res.status === 404) {
      state.plays = state.plays.filter((p) => p.id !== id);
      afterChange(form.returnTo, "Deleted the " + name + " play.", null);
      return;
    }
    if (res.status === 401) form.expired = true;
    else form.message = res.error;
    renderLog();
  }

  function afterChange(returnTo, message, gameId) {
    if (returnTo === "history") {
      form = null;
      view = "history";
      renderHistory();
      overlay().scrollTop = 0;
      focusTitle();
    } else {
      close();
    }
    state.rerender();
    // From history the result is already on screen; no "View log" needed.
    if (message) toast(message, returnTo === "history" ? null : gameId);
  }

  // ── History, standings, players ──────────────────────────────────────────

  function openHistory(gameId) {
    if (state.status !== "ok") return;
    hist = { gameId: gameId == null ? null : gameId, playerId: null, a: hist.a, b: hist.b, message: "", newName: "", newRegular: false, renaming: null, renameText: "", deleting: null };
    form = null;
    view = "history";
    showOverlay();
    renderHistory();
    focusTitle();
  }

  function playHtml(play) {
    const exps = play.expansions.length
      ? '<p class="pl-play-exp">Expansions: ' + play.expansions.map((e) => esc(e.game_name)).join(", ") + "</p>"
      : "";
    const lines = play.players
      .map(
        (l) =>
          '<li class="' + (l.is_winner ? "won" : "") + '"><span class="pl-star-cell" aria-hidden="true">' + (l.is_winner ? "★" : "") + "</span>" +
          '<span class="pl-name">' + esc(playerName(l.player_id)) + (l.is_winner ? '<span class="sr-only"> (won)</span>' : "") + "</span>" +
          '<span class="pl-score-cell">' + esc(Core.formatScore(l.score)) + "</span></li>"
      )
      .join("");
    return (
      '<article class="pl-play"><div class="pl-play-head"><h4>' + esc(play.game_name) + "</h4>" +
      '<span class="pl-when">' + esc(longDate(play.played_at)) + "</span>" +
      (canLog() ? '<button type="button" class="pl-link" data-act="edit-play" data-play-id="' + esc(play.id) + '">Edit</button>' : "") +
      "</div>" + exps + '<ul class="pl-lines-ro">' + lines + "</ul>" +
      (play.notes ? '<p class="pl-notes">Notes: ' + esc(play.notes) + "</p>" : "") + "</article>"
    );
  }

  function option(value, label, selected) {
    return '<option value="' + esc(value) + '"' + (selected ? " selected" : "") + ">" + esc(label) + "</option>";
  }

  function headToHeadHtml(table, plays) {
    if (table.length < 2) return "";
    const ids = table.map((r) => r.player_id);
    const regulars = state.players.filter((p) => p.is_regular && ids.includes(p.id)).map((p) => p.id);
    const order = regulars.concat(ids.filter((id) => !regulars.includes(id)));
    if (!ids.includes(hist.a)) hist.a = order[0];
    if (!ids.includes(hist.b) || hist.b === hist.a) hist.b = order.find((id) => id !== hist.a);
    const r = Core.headToHead(plays, hist.a, hist.b);
    const select = (which, current) =>
      '<select data-h2h="' + which + '" aria-label="Player ' + which.toUpperCase() + '">' +
      table.map((row) => option(row.player_id, row.name, row.player_id === current)).join("") + "</select>";
    const result = r.games
      ? "<strong>" + esc(playerName(hist.a)) + " " + r.aWins + " – " + esc(playerName(hist.b)) + " " + r.bWins + "</strong>" +
        (r.ties ? " · " + r.ties + (r.ties === 1 ? " tie" : " ties") : "") +
        " · " + r.games + (r.games === 1 ? " game" : " games") + " together"
      : "They have not played each other yet.";
    return (
      '<section class="pl-section"><h3>Head to head</h3><div class="pl-h2h">' + select("a", hist.a) +
      "<span>vs</span>" + select("b", hist.b) + '</div><p class="pl-h2h-result">' + result + "</p></section>"
    );
  }

  function playersSectionHtml() {
    const used = new Set();
    state.plays.forEach((p) => p.players.forEach((l) => used.add(l.player_id)));
    const rows = state.players
      .map((p) => {
        const open = '<div class="pl-player" data-player-id="' + esc(p.id) + '">';
        if (hist.renaming === p.id) {
          return (
            open + '<input id="pl-rename" type="text" maxlength="40" autocomplete="off" aria-label="New name for ' + esc(p.name) + '" value="' + esc(hist.renameText) + '">' +
            '<span class="pl-player-actions"><button type="button" class="pl-primary" data-act="p-rename-save">Save</button>' +
            '<button type="button" data-act="p-rename-cancel">Cancel</button></span></div>'
          );
        }
        if (hist.deleting === p.id) {
          return (
            open + '<span class="pl-name">Delete ' + esc(p.name) + "?</span>" +
            '<span class="pl-player-actions"><button type="button" class="pl-danger" data-act="p-delete-yes">Delete</button>' +
            '<button type="button" data-act="p-delete-no">Keep</button></span></div>'
          );
        }
        return (
          open + '<span class="pl-name">' + esc(p.name) + "</span>" +
          (p.is_regular ? '<span class="pl-tag">regular</span>' : "") +
          (p.is_active ? "" : '<span class="pl-tag muted">retired</span>') +
          '<span class="pl-player-actions">' +
          '<button type="button" data-act="p-rename">Rename</button>' +
          '<button type="button" data-act="p-regular">' + (p.is_regular ? "Not regular" : "Make regular") + "</button>" +
          '<button type="button" data-act="p-active">' + (p.is_active ? "Retire" : "Restore") + "</button>" +
          (used.has(p.id) ? "" : '<button type="button" class="pl-danger" data-act="p-delete">Delete</button>') +
          "</span></div>"
        );
      })
      .join("");
    return (
      '<section class="pl-section"><h3>Players</h3>' +
      '<p class="pl-hint">Regulars are filled in automatically when you log a play. Retired players stay in old results.</p>' +
      (rows || '<p class="pl-hint">No players yet. Add the people who play.</p>') +
      '<div class="pl-add"><input id="pl-new-player" type="text" maxlength="40" placeholder="New player name" autocomplete="off" aria-label="New player name" value="' + esc(hist.newName) + '">' +
      '<label class="pl-check"><input type="checkbox" id="pl-new-regular"' + (hist.newRegular ? " checked" : "") + "> regular</label>" +
      '<button type="button" data-act="p-add">Add player</button></div>' +
      '<p class="pl-msg" role="alert">' + hist.message + "</p></section>"
    );
  }

  function renderHistory() {
    // Carry the half-typed new player across the re-render.
    const nameBox = screen().querySelector("#pl-new-player");
    if (nameBox) {
      hist.newName = nameBox.value;
      const box = screen().querySelector("#pl-new-regular");
      hist.newRegular = !!(box && box.checked);
    }
    if (hist.clearNew) Object.assign(hist, { newName: "", newRegular: false, clearNew: false });
    const renameBox = screen().querySelector("#pl-rename");
    if (renameBox) hist.renameText = renameBox.value;
    // Put focus back where it was once the screen is rebuilt.
    const active = document.activeElement;
    const hadFocus = !!active && screen().contains(active);
    let focusKey = null;
    if (hadFocus) {
      const row = active.closest(".pl-player");
      if (active.id) focusKey = "#" + active.id;
      else if (active.getAttribute("data-h2h")) focusKey = '[data-h2h="' + active.getAttribute("data-h2h") + '"]';
      else if (row && active.getAttribute("data-act"))
        focusKey = '.pl-player[data-player-id="' + row.getAttribute("data-player-id") + '"] [data-act="' + active.getAttribute("data-act") + '"]';
    }
    const allTable = Core.standings(state.plays, state.players);
    let body;
    if (!state.plays.length) {
      body =
        '<p class="pl-empty">No plays logged yet.</p>' +
        (canLog() && !state.players.length ? '<p class="pl-hint">Add the people who play below, then log your first game.</p>' : "");
    } else {
      const gameNames = new Map();
      state.plays.forEach((p) => { if (!gameNames.has(p.game_id)) gameNames.set(p.game_id, p.game_name); });
      const gameOptions = Array.from(gameNames, (pair) => ({ id: pair[0], name: pair[1] })).sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
      );
      if (hist.gameId != null && !gameNames.has(hist.gameId)) hist.gameId = null;
      if (hist.playerId != null && !allTable.some((r) => r.player_id === hist.playerId)) hist.playerId = null;
      const shown = Core.filterPlays(state.plays, { gameId: hist.gameId, playerId: hist.playerId });
      // With a game chosen, standings and head-to-head are for that game.
      const scoped = hist.gameId == null ? state.plays : Core.filterPlays(state.plays, { gameId: hist.gameId });
      const table = hist.gameId == null ? allTable : Core.standings(scoped, state.players);
      const scope =
        hist.gameId == null
          ? ""
          : '<p class="pl-scope">' + esc(gameNames.get(hist.gameId)) + ' only <button type="button" class="pl-link" data-act="all-games">Show all games</button></p>';
      const anyTie = scoped.some((p) => p.players.filter((l) => l.is_winner).length > 1);
      body =
        '<section class="pl-section"><h3>Standings</h3>' + scope +
        '<table class="pl-table"><thead><tr><th scope="col">Player</th><th scope="col">Wins</th><th scope="col">Plays</th></tr></thead><tbody>' +
        table.map((r) => "<tr><td>" + esc(r.name) + "</td><td>" + r.wins + "</td><td>" + r.plays + "</td></tr>").join("") +
        "</tbody></table>" +
        (anyTie ? '<p class="pl-hint">A tied game counts as a win for each tied player.</p>' : "") +
        "</section>" +
        headToHeadHtml(table, scoped) +
        '<section class="pl-section"><h3>Plays</h3><div class="pl-filters">' +
        '<select id="pl-filter-game" aria-label="Filter by game">' + option("", "All games", hist.gameId == null) +
        gameOptions.map((g) => option(g.id, g.name, g.id === hist.gameId)).join("") + "</select>" +
        '<select id="pl-filter-player" aria-label="Filter by player">' + option("", "All players", hist.playerId == null) +
        allTable.map((r) => option(r.player_id, r.name, r.player_id === hist.playerId)).join("") + "</select></div>" +
        (shown.length
          ? '<ul class="pl-plays">' + shown.map((p) => "<li>" + playHtml(p) + "</li>").join("") + "</ul>"
          : '<p class="pl-empty">No plays match.</p>') +
        "</section>";
    }
    screen().innerHTML =
      '<div class="pl-head"><h2 id="pl-title" tabindex="-1">Play log</h2>' +
      (canLog() ? '<button type="button" class="pl-primary" data-act="log-from-history">＋ Log a play</button>' : "") +
      '<button type="button" class="pl-x" data-act="close" aria-label="Close">✕</button></div>' +
      body + (canLog() ? playersSectionHtml() : "");
    if (hadFocus) {
      const again = focusKey ? screen().querySelector(focusKey) : null;
      if (again) again.focus({ preventScroll: true });
      else focusTitle();
    }
  }

  // Runs a player change, then refreshes the Players list and the page.
  async function playerChange(request, apply) {
    const res = await request;
    if (view !== "history") return;
    if (res.ok) {
      apply(res.data);
      sortPlayers();
      hist.message = "";
      state.rerender();
    } else if (res.status === 401) {
      hist.message = 'Your sign-in expired. <a href="' + esc(signinUrl()) + '" target="_blank" rel="noopener">Sign in again</a>, then retry.';
    } else {
      hist.message = esc((res.fields && res.fields.name) || res.error);
    }
    renderHistory();
  }

  const replacePlayer = (data) => {
    state.players = state.players.map((p) => (p.id === data.player.id ? data.player : p));
  };

  function onPlayerAction(act, id) {
    const p = playerById(id);
    if (act === "p-add") {
      const input = screen().querySelector("#pl-new-player");
      const regular = screen().querySelector("#pl-new-regular");
      const name = input ? input.value.trim() : "";
      if (!name) {
        hist.message = "Type a name first.";
        renderHistory();
        return;
      }
      playerChange(Api.savePlayer({ name: name, is_regular: !!(regular && regular.checked) }), (data) => {
        state.players.push(data.player);
        hist.clearNew = true;
      });
      return;
    }
    if (!p) return;
    const focusIn = (sel) => {
      const el = screen().querySelector(sel);
      if (el) el.focus();
      return el;
    };
    const row = '.pl-player[data-player-id="' + id + '"] ';
    if (act === "p-rename") {
      Object.assign(hist, { renaming: id, renameText: p.name, deleting: null, message: "" });
      renderHistory();
      const box = focusIn("#pl-rename");
      if (box) box.select();
    } else if (act === "p-rename-cancel") {
      hist.renaming = null;
      hist.message = "";
      renderHistory();
      focusIn(row + "[data-act='p-rename']");
    } else if (act === "p-rename-save") {
      const box = screen().querySelector("#pl-rename");
      const name = box ? box.value.trim() : "";
      if (!name || name === p.name) return onPlayerAction("p-rename-cancel", id);
      playerChange(Api.savePlayer({ name: name }, id), (data) => {
        replacePlayer(data);
        hist.renaming = null;
      });
    } else if (act === "p-delete") {
      Object.assign(hist, { deleting: id, renaming: null, message: "" });
      renderHistory();
      focusIn(row + "[data-act='p-delete-no']");
    } else if (act === "p-delete-no") {
      hist.deleting = null;
      renderHistory();
      focusIn(row + "[data-act='p-delete']");
    } else if (act === "p-delete-yes") {
      playerChange(Api.deletePlayer(id), () => {
        state.players = state.players.filter((x) => x.id !== id);
        hist.deleting = null;
      });
    } else if (act === "p-regular") {
      playerChange(Api.savePlayer({ is_regular: !p.is_regular }, id), replacePlayer);
    } else if (act === "p-active") {
      playerChange(Api.savePlayer({ is_active: !p.is_active }, id), replacePlayer);
    }
  }

  // ── Events ───────────────────────────────────────────────────────────────

  function onOverlayClick(e) {
    const t = e.target.closest("[data-act]");
    if (!t) return;
    const act = t.getAttribute("data-act");
    if (act === "close") return requestClose();

    if (view === "log") {
      if (act === "confirm-no") {
        const was = form.confirm;
        syncFromDom();
        form.confirm = null;
        renderLog();
        const back = screen().querySelector(was === "delete" ? "[data-act='delete-play']" : "#pl-form button[type=submit]");
        if (back) back.focus();
        return;
      }
      if (act === "confirm-yes") return form.confirm === "delete" ? removePlay() : leaveLog();
      const lineEl = t.closest(".pl-line");
      const line = lineEl ? form.lines.find((l) => String(l.player_id) === lineEl.getAttribute("data-player-id")) : null;
      if (act === "winner" && line) {
        form.winnersTouched = true;
        line.is_winner = !line.is_winner;
        paintStars();
      } else if (act === "remove-line" && line) {
        syncFromDom();
        form.lines = form.lines.filter((l) => l !== line);
        renderLog();
        autoWinners();
      } else if (act === "add-new") {
        addNewPlayer();
      } else if (act === "pick-game") {
        syncFromDom();
        const g = gameById(Number(t.getAttribute("data-game-id")));
        if (g) {
          form.game = { id: g.id, name: g.name };
          form.expansions = new Map();
          delete form.errors.game;
          renderLog();
          const first = screen().querySelector(".pl-score");
          if (first) first.focus();
        }
      } else if (act === "change-game") {
        syncFromDom();
        form.game = null;
        form.expansions = new Map();
        form.search = "";
        renderLog();
        const search = screen().querySelector("#pl-game-search");
        if (search) search.focus();
      } else if (act === "delete-play") {
        syncFromDom();
        form.confirm = "delete";
        renderLog();
        const keep = screen().querySelector("[data-act='confirm-no']");
        if (keep) keep.focus();
      }
      return;
    }

    if (view === "history") {
      if (act === "edit-play") {
        const play = state.plays.find((p) => String(p.id) === t.getAttribute("data-play-id"));
        if (play) openLog(null, play, { returnTo: "history" });
      } else if (act === "log-from-history") {
        openLog(hist.gameId != null ? gameById(hist.gameId) : null, null, { returnTo: "history" });
      } else if (act === "all-games") {
        hist.gameId = null;
        renderHistory();
        focusTitle();
      } else if (act.indexOf("p-") === 0) {
        const row = t.closest(".pl-player");
        onPlayerAction(act, row ? Number(row.getAttribute("data-player-id")) : null);
      }
    }
  }

  // Typing in a score that was flagged clears its error straight away.
  function clearScoreError(input) {
    if (input.getAttribute("aria-invalid") !== "true" || (input.validity && input.validity.badInput)) return;
    const lineEl = input.closest(".pl-line");
    const i = Array.prototype.indexOf.call(lineEl.parentNode.children, lineEl);
    delete form.errors["players[" + i + "].score"];
    input.removeAttribute("aria-invalid");
    input.removeAttribute("aria-describedby");
    const note = lineEl.querySelector(".pl-error");
    if (note) note.remove();
    if (!Object.keys(form.errors).length) {
      form.message = "";
      const msg = screen().querySelector(".pl-msg");
      if (msg) msg.textContent = "";
    }
  }

  function onOverlayInput(e) {
    if (view !== "log") return;
    if (e.target.classList.contains("pl-score")) {
      syncFromDom();
      autoWinners();
      clearScoreError(e.target);
    } else if (e.target.id === "pl-game-search") {
      form.search = e.target.value;
      const box = screen().querySelector("#pl-game-results");
      if (box) box.innerHTML = gameResultsHtml(form.search);
    }
  }

  function onOverlayChange(e) {
    const t = e.target;
    if (view === "log" && t.id === "pl-add-existing" && t.value) {
      syncFromDom();
      addLine(Number(t.value));
      renderLog();
      const next = screen().querySelector(".pl-line:last-child .pl-score");
      if (next) next.focus();
    } else if (view === "history") {
      if (t.id === "pl-filter-game") hist.gameId = t.value === "" ? null : Number(t.value);
      else if (t.id === "pl-filter-player") hist.playerId = t.value === "" ? null : Number(t.value);
      else if (t.getAttribute("data-h2h") === "a") {
        const v = Number(t.value);
        if (v === hist.b) hist.b = hist.a; // picking the other side swaps them
        hist.a = v;
      } else if (t.getAttribute("data-h2h") === "b") {
        const v = Number(t.value);
        if (v === hist.a) hist.a = hist.b;
        hist.b = v;
      } else return;
      renderHistory();
    }
  }

  function onOverlayKeydown(e) {
    if (e.key !== "Enter") return;
    // Enter in a "new name" box adds the player instead of submitting.
    if (e.target.id === "pl-add-name") {
      e.preventDefault();
      addNewPlayer();
    } else if (e.target.id === "pl-new-player") {
      e.preventDefault();
      onPlayerAction("p-add", null);
    } else if (e.target.id === "pl-rename") {
      e.preventDefault();
      onPlayerAction("p-rename-save", hist.renaming);
    } else if (e.target.id === "pl-game-search") {
      e.preventDefault();
      const first = screen().querySelector("#pl-game-results [data-act='pick-game']");
      if (first) first.click();
    }
  }

  // Escape steps back one level: out of a question, out of a rename, then
  // out of the screen (asking first if the form has changes).
  function onEscape() {
    if (view === "log" && form && form.confirm) {
      const no = screen().querySelector("[data-act='confirm-no']");
      if (no) no.click();
    } else if (view === "history" && hist.renaming != null) {
      onPlayerAction("p-rename-cancel", hist.renaming);
    } else if (view === "history" && hist.deleting != null) {
      onPlayerAction("p-delete-no", hist.deleting);
    } else {
      requestClose();
    }
  }

  function onDocumentClick(e) {
    const view_ = e.target.closest("[data-toast-game-id]");
    if (view_) {
      const id = Number(view_.getAttribute("data-toast-game-id"));
      hideToast();
      openHistory(id);
      return;
    }
    const logBtn = e.target.closest("[data-log-game-id]");
    if (logBtn) {
      const g = gameById(Number(logBtn.getAttribute("data-log-game-id")));
      if (g) openLog(g, null);
      return;
    }
    const rec = e.target.closest("[data-history-game-id]");
    if (rec) openHistory(Number(rec.getAttribute("data-history-game-id")));
  }

  let bound = false;
  function bind() {
    if (bound) return;
    bound = true;
    const ov = overlay();
    ov.addEventListener("click", onOverlayClick);
    ov.addEventListener("input", onOverlayInput);
    ov.addEventListener("change", onOverlayChange);
    ov.addEventListener("keydown", onOverlayKeydown);
    ov.addEventListener("submit", (e) => {
      e.preventDefault();
      if (view === "log") save();
    });
    document.addEventListener("click", onDocumentClick);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && view) onEscape();
    });
    const history = $("plays-history");
    if (history) history.addEventListener("click", () => openHistory(null));
    const log = $("plays-log");
    if (log) log.addEventListener("click", () => openLog(null, null));
  }

  // Called once the collection has loaded. Never throws: the collection
  // must keep working whatever happens to the play log.
  async function init(options) {
    state.games = (options && options.games) || [];
    state.rerender = (options && options.rerender) || function () {};
    if (!overlay() || !Core || !Api) return;
    bind();
    try {
      const loaded = await Api.load();
      state.status = loaded.status;
      if (loaded.status === "ok") {
        state.players = loaded.players;
        state.plays = loaded.plays;
        sortPlayers();
        sortPlays();
        state.email = await Api.me();
      }
    } catch (_) {
      state.status = "error";
    }
    updateHeader();
    state.rerender();
  }

  window.PlaysUI = { init, state, recordHtml, logButtonHtml, openLog, openHistory, canLog, close };
})();
