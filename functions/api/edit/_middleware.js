// Everything under /api/edit/ requires a signed-in person.
import { authenticate } from "../../../server/auth.js";
import { error, isJsonRequest } from "../../../server/http.js";

export async function onRequest(context) {
  const user = await authenticate(context.request, context.env);
  if (!user) return error(401, "Sign in required");

  const method = context.request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && !isJsonRequest(context.request)) {
    return error(415, "Content-Type must be application/json");
  }
  context.data.user = user;
  return context.next();
}
