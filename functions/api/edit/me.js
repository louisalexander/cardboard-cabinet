import { json } from "../../../server/http.js";

export function onRequestGet(context) {
  return json({ email: context.data.user.email });
}
