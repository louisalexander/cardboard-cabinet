// Builds the context object Pages passes to a Function.
import { createFakeD1 } from "./fake-d1.mjs";

export const USER = { email: "owner@example.com" };

export function harness() {
  const { db, sqlite, close } = createFakeD1();
  const call = async (handler, { method = "GET", path = "/", body, params = {}, user = USER, env = {} } = {}) => {
    const init = { method, headers: {} };
    if (body !== undefined) {
      init.body = typeof body === "string" ? body : JSON.stringify(body);
      init.headers["Content-Type"] = "application/json";
    }
    const request = new Request("https://cardboard-cabinet.pages.dev" + path, init);
    const res = await handler({ request, env: { ...env, DB: db }, params, data: { user } });
    const text = await res.text();
    return { status: res.status, text, json: text ? JSON.parse(text) : null };
  };
  return { db, sqlite, close, call };
}
