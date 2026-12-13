// Shared by create and replace: parse, validate and check the players exist.
import { unknownPlayerIds } from "./db.js";
import { error, readJson } from "./http.js";
import { validatePlay } from "./validate.js";

// Resolves to { value } or { response }.
export async function readPlay(context) {
  const checked = validatePlay(await readJson(context.request));
  if (!checked.ok) return { response: error(400, "Check the play's details", checked.fields) };
  const ids = checked.value.players.map((p) => p.player_id);
  const missing = new Set(await unknownPlayerIds(context.env.DB, ids));
  if (missing.size) {
    const fields = {};
    ids.forEach((id, i) => {
      if (missing.has(id)) fields[`players[${i}].player_id`] = "Unknown player";
    });
    return { response: error(400, "Check the play's details", fields) };
  }
  return { value: checked.value };
}
