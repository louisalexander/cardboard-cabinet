// Who is making this request?
//
// Cloudflare Access sits in front of /api/edit/* and adds a signed token to
// requests it lets through. We verify that token ourselves on every request,
// so that removing or misconfiguring the Access application makes writes
// fail instead of opening them to everyone.
import { createRemoteJWKSet, jwtVerify } from "jose";
import { PUBLIC_READS } from "./config.js";
import { error } from "./http.js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1"]);
const jwksByDomain = new Map();

export async function verifyAccessJwt(token, env) {
  const domain = env.ACCESS_TEAM_DOMAIN.replace(/\/+$/, "");
  if (!jwksByDomain.has(domain)) {
    jwksByDomain.set(domain, createRemoteJWKSet(new URL(domain + "/cdn-cgi/access/certs")));
  }
  const { payload } = await jwtVerify(token, jwksByDomain.get(domain), {
    issuer: domain,
    audience: env.ACCESS_AUD,
  });
  return payload;
}

function tokenFrom(request) {
  const header = request.headers.get("Cf-Access-Jwt-Assertion");
  if (header) return header;
  const cookies = request.headers.get("Cookie") || "";
  for (const part of cookies.split(";")) {
    const eq = part.indexOf("=");
    if (eq > -1 && part.slice(0, eq).trim() === "CF_Authorization") return part.slice(eq + 1).trim();
  }
  return null;
}

// Resolves to { email } for a signed-in person, otherwise null. Never throws.
export async function authenticate(request, env, verify = verifyAccessJwt) {
  // Local development only: Access cannot run on localhost.
  if (env.DEV_IDENTITY_EMAIL && LOCAL_HOSTS.has(new URL(request.url).hostname)) {
    return { email: String(env.DEV_IDENTITY_EMAIL) };
  }
  const token = tokenFrom(request);
  if (!token) return null;
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return null;
  try {
    const payload = await verify(token, env);
    return payload && typeof payload.email === "string" && payload.email
      ? { email: payload.email }
      : null;
  } catch {
    return null;
  }
}

// For the public read endpoints: null means "go ahead".
export async function guardRead(context) {
  if (PUBLIC_READS) return null;
  const user = await authenticate(context.request, context.env);
  return user ? null : error(401, "Sign in required");
}
