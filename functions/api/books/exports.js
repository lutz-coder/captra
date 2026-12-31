// /api/books/exports?profile=<id>                → [{ imported, file, size }]  the kept exports
// /api/books/exports?profile=<id>&imported=<ms>  → the CSV itself, for download
import { checkProfile, listExports, readExport } from "../../../server/books.js";
import { json } from "../../../server/http.js";
import { canEditProfile } from "../../../server/permissions.js";
import { scope } from "../../../server/scope.js";

export async function onRequestGet(context) {
  const { request, env, data } = scope(context);
  const params = new URL(request.url).searchParams;
  const profile = params.get("profile");
  if (!checkProfile(profile)) return json(400, { error: "Ungültiges Profil." });
  if (!canEditProfile(data.user, profile)) return json(403, { error: "Nur für dein eigenes Profil." });
  const imported = Number(params.get("imported"));
  if (!imported) return json(200, await listExports(env.DB, profile));
  const row = await readExport(env.DB, profile, imported);
  if (!row) return json(404, { error: "Diesen Export gibt es nicht mehr." });
  const name = (row.file || "goodreads_library_export.csv").replace(/[^\w.\- ]/g, "_");
  return new Response(row.csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
    },
  });
}
