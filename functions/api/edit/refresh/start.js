import { fetchCollection } from "../../../../server/bgg.js";
import { replaceDraft } from "../../../../server/db.js";
import { error, handler, json } from "../../../../server/http.js";

// Step 1 of a refresh: read the owned games from BoardGameGeek into a draft.
// The caller then asks for details in small groups and finally publishes.
export const onRequestPost = handler(async (context) => {
  if (!context.data.user) return error(401, "Sign in required");
  const username = (context.env.BGG_USERNAME || "").trim();
  if (!username) return error(503, "No BoardGameGeek account is set up on the server");
  const games = await fetchCollection(username, context.env.BGG_PASSWORD || "");
  await replaceDraft(context.env.DB, games);
  return json({ total: games.length, ids: games.map((g) => g.id) });
});
