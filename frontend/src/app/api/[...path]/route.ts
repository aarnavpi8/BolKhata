// Forwards /api/* to the FastAPI backend, so the browser only ever talks to port 3000.
// API_URL is read at request time: http://api:8000 in Docker, http://localhost:8000 locally.

const API_URL = process.env.API_URL ?? "http://localhost:8000";

// Headers that describe one connection, not the request: fetch() refuses some of them
// ("Keep-Alive", "Upgrade", "Expect"), which used to come back as "Backend not reachable".
const HOP_BY_HOP = ["host", "connection", "keep-alive", "upgrade", "expect", "transfer-encoding", "te", "trailer", "proxy-authorization"];
// The largest real request is a 5-minute voice recording (the API allows 36 MB for it).
const MAX_BODY = 36 * 1024 * 1024;
const TIMEOUT_MS = 90_000;

async function proxy(request: Request, ctx: RouteContext<"/api/[...path]">) {
  const { path } = await ctx.params;
  // Segments arrive decoded: "..%2Fdocs" is "../docs" here and would leave /api/ on the backend.
  if (path.some((s) => s === "." || s === ".." || /[/\\]/.test(s))) {
    return Response.json({ detail: "Not Found" }, { status: 404 });
  }
  const url = new URL(request.url);
  const target = `${API_URL}/api/${path.map(encodeURIComponent).join("/")}${url.search}`;

  const headers = new Headers(request.headers);
  for (const h of HOP_BY_HOP) headers.delete(h);

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) {
    return Response.json({ detail: "Request too large." }, { status: 413 });
  }

  try {
    const hasBody = !["GET", "HEAD"].includes(request.method);
    const res = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    // fetch() already decoded the body, so drop headers that describe the raw bytes.
    const out = new Headers(res.headers);
    out.delete("content-encoding");
    out.delete("content-length");
    // Every answer is one shop's own data: nothing between here and the browser may keep a copy.
    if (!out.has("cache-control")) out.set("cache-control", "no-store");
    return new Response(res.body, { status: res.status, headers: out });
  } catch {
    return Response.json(
      { detail: "Backend not reachable. Is the API server running?" },
      { status: 502 },
    );
  }
}

export {
  proxy as GET,
  proxy as POST,
  proxy as PUT,
  proxy as PATCH,
  proxy as DELETE,
};
