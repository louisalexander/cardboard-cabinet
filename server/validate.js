// Pure validation of request bodies. No I/O: whether a player id actually
// exists is checked against the database by the caller.

const MAX_PLAYER_NAME = 40;
const MAX_GAME_NAME = 200;
const MAX_NOTES = 2000;
const MAX_PLAYERS = 20;
const MAX_EXPANSIONS = 30;

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isPositiveInt = (v) => Number.isInteger(v) && v > 0;
const result = (fields, value) =>
  Object.keys(fields).length ? { ok: false, fields } : { ok: true, value };

function checkName(raw, max, fields, key, label) {
  if (typeof raw !== "string" || !raw.trim()) {
    fields[key] = `${label} is required`;
    return undefined;
  }
  const name = raw.trim();
  if (name.length > max) {
    fields[key] = `${label} must be at most ${max} characters`;
    return undefined;
  }
  return name;
}

export function validatePlayer(body, { partial = false } = {}) {
  if (!isObject(body)) return { ok: false, fields: { body: "Expected a JSON object" } };
  const fields = {};
  const value = {};

  if (body.name !== undefined || !partial) {
    const name = checkName(body.name, MAX_PLAYER_NAME, fields, "name", "Name");
    if (name !== undefined) value.name = name;
  }
  for (const flag of ["is_regular", "is_active"]) {
    if (body[flag] === undefined) continue;
    if (typeof body[flag] !== "boolean") fields[flag] = `${flag} must be true or false`;
    else value[flag] = body[flag];
  }
  if (!partial) {
    if (value.is_regular === undefined) value.is_regular = false;
    delete value.is_active; // new players always start active
  } else if (!Object.keys(fields).length && !Object.keys(value).length) {
    fields.body = "Nothing to change";
  }
  return result(fields, value);
}

export function validatePlay(body) {
  if (!isObject(body)) return { ok: false, fields: { body: "Expected a JSON object" } };
  const fields = {};

  if (!isPositiveInt(body.game_id)) fields.game_id = "Choose a game";
  const game_name = checkName(body.game_name, MAX_GAME_NAME, fields, "game_name", "Game name");

  let played_at;
  const when = typeof body.played_at === "string" ? new Date(body.played_at) : null;
  if (!when || Number.isNaN(when.getTime())) fields.played_at = "Enter a valid date and time";
  else played_at = when.toISOString();

  let notes = "";
  if (body.notes !== undefined && body.notes !== null) {
    if (typeof body.notes !== "string") fields.notes = "Notes must be text";
    else if (body.notes.trim().length > MAX_NOTES) fields.notes = `Notes must be at most ${MAX_NOTES} characters`;
    else notes = body.notes.trim();
  }

  const players = [];
  if (!Array.isArray(body.players) || body.players.length < 1) {
    fields.players = "Add at least one player";
  } else if (body.players.length > MAX_PLAYERS) {
    fields.players = `At most ${MAX_PLAYERS} players`;
  } else {
    const seen = new Set();
    body.players.forEach((line, i) => {
      if (!isObject(line)) {
        fields[`players[${i}]`] = "Invalid player line";
        return;
      }
      if (!isPositiveInt(line.player_id)) fields[`players[${i}].player_id`] = "Unknown player";
      else if (seen.has(line.player_id)) fields[`players[${i}].player_id`] = "Player is listed twice";
      else seen.add(line.player_id);

      let score = null;
      if (line.score !== undefined && line.score !== null) {
        if (typeof line.score !== "number" || !Number.isFinite(line.score)) {
          fields[`players[${i}].score`] = "Score must be a number";
        } else score = line.score;
      }
      let is_winner = false;
      if (line.is_winner !== undefined) {
        if (typeof line.is_winner !== "boolean") fields[`players[${i}].is_winner`] = "Must be true or false";
        else is_winner = line.is_winner;
      }
      players.push({ player_id: line.player_id, score, is_winner });
    });
  }

  const expansions = [];
  if (body.expansions !== undefined && body.expansions !== null) {
    if (!Array.isArray(body.expansions)) {
      fields.expansions = "Expansions must be a list";
    } else if (body.expansions.length > MAX_EXPANSIONS) {
      fields.expansions = `At most ${MAX_EXPANSIONS} expansions`;
    } else {
      const seen = new Set();
      body.expansions.forEach((exp, i) => {
        if (!isObject(exp)) {
          fields[`expansions[${i}]`] = "Invalid expansion";
          return;
        }
        if (!isPositiveInt(exp.game_id)) fields[`expansions[${i}].game_id`] = "Unknown expansion";
        else if (exp.game_id === body.game_id) fields[`expansions[${i}].game_id`] = "An expansion cannot be the game itself";
        else if (seen.has(exp.game_id)) fields[`expansions[${i}].game_id`] = "Expansion is listed twice";
        else seen.add(exp.game_id);
        const name = checkName(exp.game_name, MAX_GAME_NAME, fields, `expansions[${i}].game_name`, "Expansion name");
        expansions.push({ game_id: exp.game_id, game_name: name });
      });
    }
  }

  return result(fields, { game_id: body.game_id, game_name, played_at, notes, expansions, players });
}
