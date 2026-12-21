// Составы групп из MusicBrainz (связь «member of band»): ITZY → YEJI, Lia, Ryujin, CHAERYEONG, YUNA.
// build-data.mjs по ним понимает, что вокал участниц на треке группы — это сама группа,
// а сайт показывает состав (schema:member).
// Запуск: node scripts/fetch/musicbrainz-groups.mjs   → data/raw/musicbrainz-groups.json (нужен data/graph-data.json)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { UA, file, raw, readJson, writeJson } from "../../config.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CACHE = file(".cache/musicbrainz/");
mkdirSync(CACHE, { recursive: true });
async function mb(path) {
  const cached = new URL(path.replace(/[^a-zA-Z0-9-]+/g, "_") + ".json", CACHE);
  if (existsSync(cached)) return JSON.parse(readFileSync(cached, "utf8"));
  for (let attempt = 0; attempt < 6; attempt++) {
    await sleep(1100);
    const res = await fetch(`https://musicbrainz.org/ws/2/${path}`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (res?.ok) { const data = await res.json(); writeFileSync(cached, JSON.stringify(data)); return data; }
    await sleep(2000 * (attempt + 1));
  }
  throw new Error(`MusicBrainz не ответил: ${path}`);
}

const data = readJson(file("data/graph-data.json"));
const groups = data.people.filter((p) => p.group && !p.id.includes(":"));
const out = {};
for (const g of groups) {
  const a = await mb(`artist/${g.id}?inc=artist-rels&fmt=json`);
  // «member of band» записана со стороны участника: direction "backward" = этот артист — группа
  const members = (a.relations || []).filter((r) => r.type === "member of band" && r.direction === "backward" && r.artist)
    .map((r) => ({ id: r.artist.id, name: r.artist.name, ended: !!r.ended }));
  if (members.length) out[g.id] = members;
}
writeJson(raw("musicbrainz-groups.json"), { source: "MusicBrainz (CC0)", members: out });
console.log(`Групп: ${groups.length}, с известным составом: ${Object.keys(out).length}`);
