import { guardRead } from "../../server/auth.js";
import { getCollection } from "../../server/db.js";
import { handler, json } from "../../server/http.js";

// The collection as last refreshed from BoardGameGeek. Empty until the first
// refresh; the site then falls back to the games.json it was deployed with.
export const onRequestGet = handler(async (context) => {
  const denied = await guardRead(context);
  if (denied) return denied;
  const collection = await getCollection(context.env.DB);
  return json(collection || { games: [], refreshed_at: null });
});
