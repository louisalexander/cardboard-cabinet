// Visiting this path forces the Access login; once through, go back to the page.
//
// `return` is only honoured when it resolves to this same site. It is parsed
// the way a browser would parse it (tabs and newlines stripped, backslashes
// treated as slashes), so "/\t/evil.example" cannot slip through as a path.
export function onRequestGet(context) {
  const here = new URL(context.request.url);
  let target = "/";
  try {
    const wanted = here.searchParams.get("return") || "/";
    const resolved = new URL(wanted, here.origin);
    if (wanted.startsWith("/") && resolved.origin === here.origin) {
      target = resolved.pathname + resolved.search;
    }
  } catch {
    target = "/";
  }
  return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
}
