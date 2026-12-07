// Sync server: stores one encrypted blob per store id in the KV namespace bound as BLOBS.
// It never sees the code or the key, only { v, iv, data } ciphertext. No logging of ids or bodies.
// shortcut: no rate limiting or auth beyond the unguessable id; add a platform rate-limit rule if abused.
// shortcut: KV is eventually consistent (a read in another region can lag up to ~60 s), which the
// client's merge tolerates; move to a strongly consistent store if devices must see writes instantly.

const MAX_BYTES = 1024 * 1024;
const PATH = /^\/v1\/([0-9a-f]{64})$/;

function headers(request, env, extra = {}) {
  const h = { "Cache-Control": "no-store", ...extra };
  const origin = request.headers.get("Origin");
  if (origin && env.ALLOWED_ORIGIN && origin === env.ALLOWED_ORIGIN) {
    Object.assign(h, {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, PUT, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "86400",
      Vary: "Origin",
    });
  }
  return h;
}

function validBlob(text) {
  let body;
  try { body = JSON.parse(text); } catch { return false; }
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const keys = Object.keys(body).sort().join(",");
  return keys === "data,iv,v" && body.v === 1 && typeof body.iv === "string" && typeof body.data === "string";
}

export async function handle(request, env) {
  const reply = (status, body = null, extra) => new Response(body, { status, headers: headers(request, env, extra) });
  const match = PATH.exec(new URL(request.url).pathname);
  if (!match) return reply(404);
  const id = match[1];

  if (request.method === "OPTIONS") return reply(204);
  if (request.method === "GET") {
    const blob = await env.BLOBS.get(id);
    return blob == null ? reply(404) : reply(200, blob, { "Content-Type": "application/json" });
  }
  if (request.method === "PUT") {
    if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BYTES) return reply(413);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > MAX_BYTES) return reply(413);
    const text = new TextDecoder().decode(bytes);
    if (!validBlob(text)) return reply(400);
    await env.BLOBS.put(id, text);
    return reply(204);
  }
  return reply(405, null, { Allow: "GET, PUT, OPTIONS" });
}

export default { fetch: handle };
