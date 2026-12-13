import { deletePlay, replacePlay } from "../../../../server/db.js";
import { error, handler, json, parseId } from "../../../../server/http.js";
import { readPlay } from "../../../../server/play-request.js";

const notFound = () => error(404, "Play not found");

export const onRequestPut = handler(async (context) => {
  const id = parseId(context.params.id);
  if (id === null) return notFound();
  const { value, response } = await readPlay(context);
  if (response) return response;
  const play = await replacePlay(context.env.DB, id, value);
  return play ? json({ play }) : notFound();
});

export const onRequestDelete = handler(async (context) => {
  const id = parseId(context.params.id);
  if (id === null) return notFound();
  return (await deletePlay(context.env.DB, id)) ? new Response(null, { status: 204 }) : notFound();
});
