import { createPlay } from "../../../../server/db.js";
import { handler, json } from "../../../../server/http.js";
import { readPlay } from "../../../../server/play-request.js";

export const onRequestPost = handler(async (context) => {
  const { value, response } = await readPlay(context);
  if (response) return response;
  return json({ play: await createPlay(context.env.DB, value, context.data.user.email) }, 201);
});
