import { createPlayer } from "../../../../server/db.js";
import { error, handler, json, readJson } from "../../../../server/http.js";
import { validatePlayer } from "../../../../server/validate.js";

export const onRequestPost = handler(async (context) => {
  const checked = validatePlayer(await readJson(context.request), { partial: false });
  if (!checked.ok) return error(400, "Check the player's details", checked.fields);
  try {
    return json({ player: await createPlayer(context.env.DB, checked.value) }, 201);
  } catch (err) {
    if (err.code === "duplicate_name") return error(409, err.message);
    throw err;
  }
});
