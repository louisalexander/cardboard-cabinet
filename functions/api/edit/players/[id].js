import { deletePlayer, updatePlayer } from "../../../../server/db.js";
import { error, handler, json, parseId, readJson } from "../../../../server/http.js";
import { validatePlayer } from "../../../../server/validate.js";

const notFound = () => error(404, "Player not found");

export const onRequestPatch = handler(async (context) => {
  const id = parseId(context.params.id);
  if (id === null) return notFound();
  const checked = validatePlayer(await readJson(context.request), { partial: true });
  if (!checked.ok) return error(400, "Check the player's details", checked.fields);
  try {
    const player = await updatePlayer(context.env.DB, id, checked.value);
    return player ? json({ player }) : notFound();
  } catch (err) {
    if (err.code === "duplicate_name") return error(409, err.message);
    throw err;
  }
});

export const onRequestDelete = handler(async (context) => {
  const id = parseId(context.params.id);
  if (id === null) return notFound();
  const outcome = await deletePlayer(context.env.DB, id);
  if (outcome === "missing") return notFound();
  if (outcome === "has_plays") return error(409, "This player has logged plays and can only be retired");
  return new Response(null, { status: 204 });
});
