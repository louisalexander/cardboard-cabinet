import { publishDraft } from "../../../../server/db.js";
import { error, handler, json } from "../../../../server/http.js";

// Step 3 of a refresh: make the draft the collection everyone sees.
export const onRequestPost = handler(async (context) => {
  if (!context.data.user) return error(401, "Sign in required");
  const result = await publishDraft(context.env.DB);
  return result ? json(result) : error(409, "There is no refresh in progress");
});
