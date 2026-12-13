import { fetchDetails } from "../../../../server/bgg.js";
import { getDraftGames, saveDraftDetails } from "../../../../server/db.js";
import { error, handler, json, readJson } from "../../../../server/http.js";

// Each game costs two requests to BoardGameGeek, and one call here must stay
// well inside the platform's limit on outgoing requests.
const MAX_IDS = 15;

// Step 2 of a refresh: fill in mechanics, people and weight for some games.
export const onRequestPost = handler(async (context) => {
  if (!context.data.user) return error(401, "Sign in required");
  const body = await readJson(context.request);
  const ids = body && body.ids;
  const valid = Array.isArray(ids) && ids.length > 0 && ids.length <= MAX_IDS && ids.every((id) => Number.isInteger(id) && id > 0);
  if (!valid) return error(400, "ids must be a list of 1 to " + MAX_IDS + " game ids");

  const games = await getDraftGames(context.env.DB, [...new Set(ids)]);
  const { done, failed } = await fetchDetails(games);
  await saveDraftDetails(context.env.DB, done);
  return json({ done: done.map((g) => g.id), failed });
});
