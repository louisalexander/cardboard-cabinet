// Visiting this path forces the Access login; once through, go back to the page.
export function onRequestGet(context) {
  const wanted = new URL(context.request.url).searchParams.get("return") || "/";
  const safe = /^\/(?![/\\])/.test(wanted) ? wanted : "/";
  return new Response(null, { status: 302, headers: { Location: safe, "Cache-Control": "no-store" } });
}
