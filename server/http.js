// Small helpers for the server's responses.

export function json(status, data, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

export async function readJson(request, maxBytes) {
  const text = await request.text();
  if (maxBytes && text.length > maxBytes) throw new Error("zu groß");
  return JSON.parse(text);
}
