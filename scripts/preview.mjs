// Preview on your own computer, without Cloudflare:  npm start  → http://localhost:8787
//
// A small server that behaves like Cloudflare Pages:
//   - public/ is served as it will be online
//   - /api/… calls the same files in functions/ as online (functions/api/auth/[[path]].js for /api/auth/…)
//   - the database is an SQLite file in .preview/ (kept between starts), the demo has its own file next to it
//   - login works as online (passkeys work on localhost). The first start prints an invite link for the admin.
//     PREVIEW_NO_LOGIN=1 npm start skips the login (everyone is admin).
// Covers, blurbs and AI fetch their data from the internet as online.

import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".md": "text/plain; charset=utf-8" };

let fakeD1;
try {
  ({ fakeD1 } = await import("../tests/server/fake_d1.mjs"));
} catch (error) {
  console.error("The preview needs Node.js 22 or newer (for the built-in SQLite database).");
  console.error(error.message);
  process.exit(1);
}

// GROQ_API_KEY etc. from .dev.vars (if there is one)
function devVars() {
  const file = join(ROOT, ".dev.vars");
  if (!existsSync(file)) return {};
  const vars = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m) vars[m[1]] = m[2].replace(/^"|"$/g, "");
  }
  return vars;
}

mkdirSync(join(ROOT, ".preview"), { recursive: true });
const { migrate } = await import("../server/migrations.js");
const { createInvite } = await import("../server/invites.js");
const env = {
  DB: fakeD1(process.env.PREVIEW_DB || join(ROOT, ".preview", "captra.sqlite")),
  DEMO_DB: fakeD1(join(ROOT, ".preview", "demo.sqlite")),
  DEV_LOGIN: "1",
  DEMO_PASSWORD: "demo",
  ...(process.env.PREVIEW_NO_LOGIN === "1" ? { DEV_NO_LOGIN: "1" } : {}),
  ...devVars(),
};
await migrate(env.DB);   // a preview database from before 4.0 gets the new table names
const { resetDemo } = await import("../demo/demo.mjs");
if (!(await env.DEMO_DB.prepare("SELECT COUNT(*) AS n FROM books").first()).n) await resetDemo(env.DEMO_DB);

// /api/books/updated → functions/api/books/updated.js, /api/books → functions/api/books/index.js,
// /api/auth/… → functions/api/auth/[[path]].js
function functionFile(path) {
  const base = join(ROOT, "functions", normalize(path).replace(/^[/\\]+/, ""));
  for (const file of [`${base}.js`, join(base, "index.js")]) if (existsSync(file)) return file;
  if (path.startsWith("/api/auth/")) return join(ROOT, "functions", "api", "auth", "[[path]].js");
  return null;
}

async function callFunction(request, path) {
  const file = functionFile(path);
  if (!file) return new Response(JSON.stringify({ error: "Not found." }), { status: 404 });
  const module = await import(pathToFileURL(file).href);
  const handler = module[`onRequest${request.method[0]}${request.method.slice(1).toLowerCase()}`] || module.onRequest;
  if (!handler) return new Response("Method not allowed", { status: 405 });
  const middleware = await import(pathToFileURL(join(ROOT, "functions", "api", "_middleware.js")).href);
  const context = { request, env, data: {}, params: {}, waitUntil: () => {} };
  context.next = () => handler(context);
  return middleware.onRequest(context);
}

function serveFile(path) {
  let file = join(ROOT, "public", normalize(decodeURIComponent(path)).replace(/^[/\\]+/, ""));
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!file.startsWith(join(ROOT, "public")) || !existsSync(file)) return new Response("Not found", { status: 404 });
  return new Response(readFileSync(file), { headers: { "Content-Type": TYPES[extname(file)] || "application/octet-stream", "Cache-Control": "no-cache" } });
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  const request = new Request(url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : body });
  let response;
  try {
    response = url.pathname.startsWith("/api/") ? await callFunction(request, url.pathname) : serveFile(url.pathname);
  } catch (error) {
    console.error(error);
    response = new Response(JSON.stringify({ error: error.message }), { status: 500 });
  }
  const headers = Object.fromEntries([...response.headers].filter(([name]) => name.toLowerCase() !== "set-cookie"));
  const cookies = response.headers.getSetCookie();
  if (cookies.length) headers["Set-Cookie"] = cookies;
  res.writeHead(response.status, headers);
  res.end(Buffer.from(await response.arrayBuffer()));
}).listen(PORT, async () => {
  console.log(`Preview running: http://localhost:${PORT}  (stop with Ctrl+C)`);
  const users = await env.DB.prepare('SELECT COUNT(*) AS n FROM "user"').first();
  if (!env.DEV_NO_LOGIN && !users.n) {
    const { token } = await createInvite(env.DB, { name: "Admin", role: "admin" });
    console.log(`No account yet. Create yours with this link: http://localhost:${PORT}/invite.html#${token}`);
  }
  if (!env.DEV_NO_LOGIN) console.log(`Demo password in the preview: ${env.DEMO_PASSWORD}`);
});
