import { guardRead } from "../../server/auth.js";
import { listPlays } from "../../server/db.js";
import { handler, json } from "../../server/http.js";

export const onRequestGet = handler(async (context) => {
  const denied = await guardRead(context);
  if (denied) return denied;
  return json({ plays: await listPlays(context.env.DB) });
});
