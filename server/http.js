// Small helpers shared by every Function.

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export function error(status, message, fields) {
  return json(fields ? { error: message, fields } : { error: message }, status);
}

export function isJsonRequest(request) {
  const type = (request.headers.get("Content-Type") || "").toLowerCase();
  return type.split(";")[0].trim() === "application/json";
}

// Parses a JSON body. Throws { status } so handlers can map it to a response.
export async function readJson(request) {
  if (!isJsonRequest(request)) throw { status: 415, message: "Content-Type must be application/json" };
  try {
    return await request.json();
  } catch {
    throw { status: 400, message: "Request body is not valid JSON" };
  }
}

// Route ids arrive as strings; anything but a positive integer is "not found".
export function parseId(raw) {
  return /^[1-9]\d{0,14}$/.test(String(raw)) ? Number(raw) : null;
}

// Wraps a handler so that a thrown { status, message } (see readJson) becomes
// an error response, and anything unexpected becomes a plain 500.
export function handler(fn) {
  return async (context) => {
    try {
      return await fn(context);
    } catch (err) {
      if (err && Number.isInteger(err.status)) return error(err.status, err.message || "Request failed");
      console.error(err);
      return error(500, "Something went wrong");
    }
  };
}
