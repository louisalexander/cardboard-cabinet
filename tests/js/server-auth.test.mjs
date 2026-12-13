import { test } from "node:test";
import assert from "node:assert/strict";
import { authenticate } from "../../server/auth.js";
import { onRequest as middleware } from "../../functions/api/edit/_middleware.js";
import { onRequestGet as signin } from "../../functions/api/edit/signin.js";
import { onRequestGet as me } from "../../functions/api/edit/me.js";

const PROD = "https://cardboard-cabinet.pages.dev";
const ENV = { ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com", ACCESS_AUD: "aud123" };
const okVerify = async (token) => (token === "good" ? { email: "owner@example.com" } : null);
const req = (path, init = {}, origin = PROD) => new Request(origin + path, init);

test("no token → null", async () => {
  assert.equal(await authenticate(req("/api/edit/me"), ENV, okVerify), null);
});

test("header token verified → email", async () => {
  const r = req("/api/edit/me", { headers: { "Cf-Access-Jwt-Assertion": "good" } });
  assert.deepEqual(await authenticate(r, ENV, okVerify), { email: "owner@example.com" });
});

test("cookie token is used when header is absent", async () => {
  const r = req("/api/plays", { headers: { Cookie: "a=b; CF_Authorization=good; c=d" } });
  assert.deepEqual(await authenticate(r, ENV, okVerify), { email: "owner@example.com" });
});

test("a bad token → null", async () => {
  const r = req("/api/edit/me", { headers: { "Cf-Access-Jwt-Assertion": "forged" } });
  assert.equal(await authenticate(r, ENV, okVerify), null);
});

test("missing ACCESS_AUD or team domain → null even with a token", async () => {
  const r = req("/api/edit/me", { headers: { "Cf-Access-Jwt-Assertion": "good" } });
  const always = async () => ({ email: "owner@example.com" });
  assert.equal(await authenticate(r, { ACCESS_TEAM_DOMAIN: ENV.ACCESS_TEAM_DOMAIN }, always), null);
  assert.equal(await authenticate(r, { ACCESS_AUD: "aud123" }, always), null);
  assert.equal(await authenticate(r, {}, always), null);
});

test("verify throwing → null", async () => {
  const r = req("/api/edit/me", { headers: { "Cf-Access-Jwt-Assertion": "good" } });
  const boom = async () => { throw new Error("bad signature"); };
  assert.equal(await authenticate(r, ENV, boom), null);
});

test("payload without email → null", async () => {
  const r = req("/api/edit/me", { headers: { "Cf-Access-Jwt-Assertion": "good" } });
  assert.equal(await authenticate(r, ENV, async () => ({ sub: "abc" })), null);
});

test("the real verifier rejects a garbage token without throwing", async () => {
  const r = req("/api/edit/me", { headers: { "Cf-Access-Jwt-Assertion": "not-a-jwt" } });
  assert.equal(await authenticate(r, ENV), null);
});

test("DEV_IDENTITY_EMAIL works on localhost", async () => {
  const env = { DEV_IDENTITY_EMAIL: "dev@example.com" };
  assert.deepEqual(await authenticate(req("/api/edit/me", {}, "http://localhost:8788"), env), { email: "dev@example.com" });
  assert.deepEqual(await authenticate(req("/api/edit/me", {}, "http://127.0.0.1:8788"), env), { email: "dev@example.com" });
});

test("DEV_IDENTITY_EMAIL is ignored on cardboard-cabinet.pages.dev", async () => {
  const env = { ...ENV, DEV_IDENTITY_EMAIL: "dev@example.com" };
  assert.equal(await authenticate(req("/api/edit/me"), env, okVerify), null);
  assert.equal(await authenticate(req("/api/edit/me", {}, "https://localhost.evil.example"), env, okVerify), null);
});

const ctx = (request, env = {}) => {
  const c = { request, env, params: {}, data: {}, nextCalled: false };
  c.next = async () => { c.nextCalled = true; return new Response("handler"); };
  return c;
};
const DEV = { DEV_IDENTITY_EMAIL: "dev@example.com" };
const local = (path, init) => req(path, init, "http://localhost:8788");

test("middleware returns 401 and does not call next when unauthenticated", async () => {
  const c = ctx(req("/api/edit/me"), ENV);
  const res = await middleware(c);
  assert.equal(res.status, 401);
  assert.equal(c.nextCalled, false);
  assert.deepEqual(await res.json(), { error: "Sign in required" });
});

test("middleware sets data.user and calls next when authenticated", async () => {
  const c = ctx(local("/api/edit/me"), DEV);
  const res = await middleware(c);
  assert.equal(c.nextCalled, true);
  assert.deepEqual(c.data.user, { email: "dev@example.com" });
  assert.equal(await res.text(), "handler");
});

test("middleware returns 415 for POST without JSON content type", async () => {
  const c = ctx(local("/api/edit/plays", { method: "POST", body: "a=b", headers: { "Content-Type": "application/x-www-form-urlencoded" } }), DEV);
  const res = await middleware(c);
  assert.equal(res.status, 415);
  assert.equal(c.nextCalled, false);
});

test("middleware lets a JSON POST and a bodiless DELETE with JSON content type through", async () => {
  const post = ctx(local("/api/edit/plays", { method: "POST", body: "{}", headers: { "Content-Type": "application/json; charset=utf-8" } }), DEV);
  await middleware(post);
  assert.equal(post.nextCalled, true);
});

test("me returns the signed-in email", async () => {
  const c = ctx(local("/api/edit/me"), DEV);
  c.data.user = { email: "dev@example.com" };
  assert.deepEqual(await (await me(c)).json(), { email: "dev@example.com" });
});

test("signin redirects to a local path and refuses //evil.example and https://evil.example", async () => {
  const go = async (ret) => {
    const q = ret === undefined ? "" : "?return=" + encodeURIComponent(ret);
    const res = await signin(ctx(req("/api/edit/signin" + q)));
    assert.equal(res.status, 302);
    return res.headers.get("Location");
  };
  assert.equal(await go("/?view=list"), "/?view=list");
  assert.equal(await go(undefined), "/");
  assert.equal(await go("//evil.example"), "/");
  assert.equal(await go("https://evil.example"), "/");
  assert.equal(await go("/\\evil.example"), "/");
  assert.equal(await go("javascript:alert(1)"), "/");
});

test("signin refuses paths that browsers would read as another site", async () => {
  const go = async (ret) => {
    const res = await signin(ctx(req("/api/edit/signin?return=" + encodeURIComponent(ret))));
    assert.equal(res.status, 302);
    return new URL(res.headers.get("Location"), "https://cardboard-cabinet.pages.dev").origin;
  };
  // Browsers strip tabs and newlines from URLs, turning "/\t/evil" into "//evil".
  for (const ret of ["/\t/evil.example", "/\t\\evil.example", "/\n/evil.example", "/\r/evil.example", "/ /evil.example"]) {
    assert.equal(await go(ret), "https://cardboard-cabinet.pages.dev", JSON.stringify(ret));
  }
});

test("signin keeps the path and query of a same-site return", async () => {
  const res = await signin(ctx(req("/api/edit/signin?return=" + encodeURIComponent("/index.html?view=list&x=1"))));
  assert.equal(res.headers.get("Location"), "/index.html?view=list&x=1");
});
