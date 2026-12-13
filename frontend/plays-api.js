// Talks to the play-log API. Loaded in the browser as window.PlaysApi.
(function () {
  const isJson = (r) => (r.headers.get("Content-Type") || "").toLowerCase().includes("application/json");

  // Players and plays. "absent" means this server has no play log at all
  // (the local FastAPI app, or a plain static server): hide the feature.
  async function load() {
    try {
      const [pr, lr] = await Promise.all([
        fetch("/api/players", { headers: { Accept: "application/json" } }),
        fetch("/api/plays", { headers: { Accept: "application/json" } }),
      ]);
      if (pr.status === 404 || (pr.ok && !isJson(pr))) return { status: "absent" };
      if (!pr.ok || !lr.ok || !isJson(lr)) return { status: "error" };
      const players = (await pr.json()).players;
      const plays = (await lr.json()).plays;
      if (!Array.isArray(players) || !Array.isArray(plays)) return { status: "error" };
      return { status: "ok", players, plays };
    } catch (_) {
      return { status: "error" };
    }
  }

  // The signed-in email, or null. A redirect to the login page counts as null.
  async function me() {
    try {
      const r = await fetch("/api/edit/me", { redirect: "manual", headers: { Accept: "application/json" } });
      if (!r.ok || !isJson(r)) return null;
      const body = await r.json();
      return typeof body.email === "string" ? body.email : null;
    } catch (_) {
      return null;
    }
  }

  // Resolves { ok:true, data } or { ok:false, status, error, fields }.
  // status 401 covers every way of not being signed in, including the
  // redirect Cloudflare Access sends when a session has expired.
  async function write(method, url, body) {
    let r;
    try {
      r = await fetch(url, {
        method,
        redirect: "manual",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (_) {
      return { ok: false, status: 0, error: "Could not reach the server. Check your connection and try again." };
    }
    if (r.type === "opaqueredirect" || r.status === 0 || r.status === 401 || r.status === 403 || (r.status >= 300 && r.status < 400)) {
      return { ok: false, status: 401, error: "Sign in required" };
    }
    if (r.status === 204) return { ok: true, data: null };
    let data = null;
    try {
      data = isJson(r) ? await r.json() : null;
    } catch (_) {
      data = null;
    }
    if (!r.ok) {
      return { ok: false, status: r.status, error: (data && data.error) || "Something went wrong", fields: (data && data.fields) || null };
    }
    return { ok: true, data };
  }

  const api = {
    load,
    me,
    savePlayer: (body, id) => (id ? write("PATCH", "/api/edit/players/" + id, body) : write("POST", "/api/edit/players", body)),
    deletePlayer: (id) => write("DELETE", "/api/edit/players/" + id),
    savePlay: (body, id) => (id ? write("PUT", "/api/edit/plays/" + id, body) : write("POST", "/api/edit/plays", body)),
    deletePlay: (id) => write("DELETE", "/api/edit/plays/" + id),
    // Refreshing the collection from BoardGameGeek, in three steps.
    refreshStart: () => write("POST", "/api/edit/refresh/start", {}),
    refreshDetails: (ids) => write("POST", "/api/edit/refresh/details", { ids }),
    refreshFinish: () => write("POST", "/api/edit/refresh/finish", {}),
  };
  if (typeof window !== "undefined") window.PlaysApi = api;
})();
