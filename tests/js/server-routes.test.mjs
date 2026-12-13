// Structural guard: the only place a handler that changes data may live is
// under functions/api/edit/, where _middleware.js requires sign-in.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const FUNCTIONS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "functions");
const EDIT = path.join(FUNCTIONS, "api", "edit");

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? jsFiles(full) : e.name.endsWith(".js") ? [full] : [];
  });
}

test("no Function outside /api/edit/ exports anything but a GET handler", async () => {
  const offenders = [];
  for (const file of jsFiles(FUNCTIONS)) {
    if (file.startsWith(EDIT + path.sep)) continue;
    const mod = await import(pathToFileURL(file).href);
    for (const name of Object.keys(mod)) {
      if (name.startsWith("onRequest") && name !== "onRequestGet") offenders.push(path.relative(FUNCTIONS, file) + ": " + name);
    }
  }
  assert.deepEqual(offenders, []);
});

test("/api/edit/ has a middleware that handles every method", async () => {
  const mod = await import(pathToFileURL(path.join(EDIT, "_middleware.js")).href);
  assert.equal(typeof mod.onRequest, "function");
});

test("every write handler exists under /api/edit/", () => {
  const files = jsFiles(EDIT).map((f) => path.relative(EDIT, f)).sort();
  assert.deepEqual(files, ["_middleware.js", "me.js", "players/[id].js", "players/index.js", "plays/[id].js", "plays/index.js", "refresh/details.js", "refresh/finish.js", "refresh/start.js", "signin.js"]);
});
