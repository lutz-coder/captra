// Builds public/data/world_map.json, the country shapes for the map on the page "Erschienen".
// No need to run it, the file is in the repository. Only if you want the map different
// (other precision, other projection):
//
//   mkdir /tmp/map && cd /tmp/map && npm pack world-atlas@2 topojson-client@3 i18n-iso-countries@7
//   for f in *.tgz; do mkdir "${f%.tgz}" && tar xzf "$f" -C "${f%.tgz}"; done
//   node <this folder>/scripts/build_world_map.cjs /tmp/map
//
// Sources: country shapes from Natural Earth (public domain) via the package world-atlas (ISC licence),
// German country names from i18n-iso-countries (MIT licence).
// Projection: Mercator.

const fs = require("fs");
const path = require("path");

const dir = process.argv[2];
if (!dir) throw new Error("Ordner mit den entpackten Paketen angeben");
const find = (prefix) => path.join(dir, fs.readdirSync(dir).find((f) => f.startsWith(prefix) && !f.endsWith(".tgz")), "package");
const topojson = require(path.join(find("topojson-client"), "dist", "topojson-client.js"));
const world = JSON.parse(fs.readFileSync(path.join(find("world-atlas"), "countries-110m.json"), "utf8"));
const codes = JSON.parse(fs.readFileSync(path.join(find("i18n-iso-countries"), "codes.json"), "utf8"));
const german = JSON.parse(fs.readFileSync(path.join(find("i18n-iso-countries"), "langs", "de.json"), "utf8")).countries;

const alpha2 = new Map(codes.map(([a2, , numeric]) => [numeric, a2]));
const nameOf = (a2) => (Array.isArray(german[a2]) ? german[a2][0] : german[a2]);

// Mercator: the familiar school map, Europe in the middle.
// The north is strongly enlarged, so the map ends at 84° at the top and -58° at the bottom (no Antarctica).
function project([lon, lat]) {
  const phi = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
  return [(lon * Math.PI) / 180, Math.log(Math.tan(Math.PI / 4 + phi / 2))];
}
const SCALE = 140;   // pixels per unit
const top = 84;
const yTop = project([0, top])[1];
const point = (p) => {
  const [x, y] = project(p);
  return [(x + Math.PI) * SCALE, (yTop - y) * SCALE];
};
// Rings that cross the date line (180°) (Russia, Fiji) would otherwise jump across the
// whole map. So keep counting (181°, 182° …): that part then lies just outside.
function unwrap(r) {
  const out = [];
  let shift = 0;
  for (const [lon0, lat] of r) {
    let lon = lon0 + shift;
    const prev = out.length ? out[out.length - 1][0] : lon;
    if (lon - prev > 180) { shift -= 360; lon -= 360; }
    else if (lon - prev < -180) { shift += 360; lon += 360; }
    out.push([lon, lat]);
  }
  return out;
}
// Hawaii (and the small piece of Fiji left of the date line) are left out, so the map gets bigger
const leftOut = (r, id) => (id === "840" || id === "242") && r.every(([lon, lat]) => lon < -150 && lat < 30);

const countries = [];
for (const f of topojson.feature(world, world.objects.countries).features) {
  if (f.id === "010") continue;   // Antarctica
  const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
  const own = [];
  for (const poly of polys) for (const r of poly) if (!leftOut(r, f.id)) own.push(unwrap(r).map(point));
  const d = own;
  let code = alpha2.get(f.id) || "";
  if (!code && f.properties.name === "Kosovo") code = "XK";
  countries.push({ code, name: code ? (code === "XK" ? "Kosovo" : nameOf(code)) : f.properties.name, d });
}
// Crop to the countries (no empty margin) and only then turn into SVG paths
const all = countries.flatMap((c) => c.d.flat());
const minX = Math.min(...all.map((p) => p[0])), maxX = Math.max(...all.map((p) => p[0]));
const minY = Math.min(...all.map((p) => p[1])), maxY = Math.max(...all.map((p) => p[1]));
const width = Math.round(maxX - minX), height = Math.round(maxY - minY);
for (const c of countries) c.d = c.d.map((r) => `M${r.map(([x, y]) => `${(x - minX).toFixed(1)},${(y - minY).toFixed(1)}`).join("L")}Z`).join("");
countries.sort((a, b) => a.code.localeCompare(b.code));
const out = path.join(__dirname, "..", "public", "data", "world_map.json");
// all German country names, also for small countries missing on the map (e.g. Malta)
const names = Object.fromEntries(codes.map(([a2]) => [a2, nameOf(a2)]).filter(([, n]) => n));
names.XK = "Kosovo";
fs.writeFileSync(out, JSON.stringify({ width, height, quelle: "Natural Earth (gemeinfrei) über world-atlas, Mercator-Projektion", names, countries }));
console.log(`${countries.length} countries, ${width} × ${height}, ${Math.round(fs.statSync(out).size / 1024)} KB → ${out}`);
