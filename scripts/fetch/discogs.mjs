// Дополняет роли из Discogs: продюсеры, авторы, сведение и т.д. берутся из буклетов релизов.
// Токен НЕ хранится в проекте: скрипт читает его из переменной DISCOGS_TOKEN или из ~/.discogs-token.
// Запуск: node scripts/fetch/discogs.mjs   → data/raw/discogs.json (нужен data/raw/musicbrainz.json)

import { readFileSync } from "node:fs";
import { UA, raw, readJson, writeJson } from "../../config.mjs";
import { homedir } from "node:os";

const TOKEN = process.env.DISCOGS_TOKEN || readFileSync(`${homedir()}/.discogs-token`, "utf8").trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function dg(path) {
  for (let attempt = 0; attempt < 6; attempt++) {
    await sleep(1100); // лимит Discogs: 60 запросов в минуту
    const res = await fetch(`https://api.discogs.com/${path}`, {
      headers: { "User-Agent": UA, Authorization: `Discogs token=${TOKEN}` },
    });
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    await sleep(5000 * (attempt + 1)); // 429 — слишком часто, ждём
  }
  throw new Error(`Discogs не ответил: ${path}`);
}

// Наши артисты на Discogs → как их зовут в data.json
const ARTISTS = { 1345479: "Charli xcx", 3150192: "SOPHIE", 3608240: "A. G. Cook" };

// Роль Discogs (например "Producer [Additional]", "Written-By") → наша роль
function mapRole(raw) {
  const r = raw.toLowerCase();
  if (/executive|a&r|management|coordinat/.test(r)) return null; // это не работа над звуком трека
  if (/remix/.test(r)) return "remixer";
  if (/featuring/.test(r)) return "featuring";
  if (/producer|produced by|co-producer|programmed/.test(r)) return "producer";
  if (/written|songwriter|lyrics|music by|composed/.test(r)) return "writer";
  if (/mixed by|^mix/.test(r)) return "mixing";
  if (/recorded by|engineer/.test(r)) return "engineer";
  if (/^vocals|backing vocals|lead vocals/.test(r)) return "vocals";
  return null; // мастеринг, дизайн обложки, фото и т.п. не берём
}

// "A1, A3", "1 to 4", "" (= все треки) → функция «относится ли к позиции»
function trackFilter(spec, positions) {
  if (!spec || !spec.trim()) return () => true;
  const set = new Set();
  for (const part of spec.split(",").map((s) => s.trim())) {
    const m = part.match(/^(\S+)\s+to\s+(\S+)$/i);
    if (m) {
      const a = positions.indexOf(m[1]), b = positions.indexOf(m[2]);
      if (a >= 0 && b >= a) positions.slice(a, b + 1).forEach((p) => set.add(p));
    } else set.add(part);
  }
  return (pos) => set.has(pos);
}

const cleanName = (n) => n.replace(/\s\(\d+\)$/, "").trim(); // "Sophie (42)" → "Sophie"
const songKey = (title) => title.toLowerCase()
  .replace(/\s*[\(\[](feat|ft|with)\.?[^\)\]]*[\)\]]/g, "")
  .replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const mb = readJson(raw("musicbrainz.json"));
// ключ песни → id трека в наших данных (для каждого владельца отдельно)
const ourTracks = new Map();
for (const t of mb.tracks) ourTracks.set(`${t.owner}|${songKey(t.title)}`, t.id);

const credits = [];
const seen = new Set();
let releasesRead = 0, matched = new Set();

for (const [artistId, owner] of Object.entries(ARTISTS)) {
  // 1. Все релизы, где артист — основной исполнитель
  const items = [];
  for (let page = 1; ; page++) {
    const d = await dg(`artists/${artistId}/releases?per_page=100&page=${page}`);
    items.push(...d.releases.filter((r) => r.role === "Main"));
    if (page >= d.pagination.pages) break;
  }
  console.log(`${owner}: ${items.length} релизов на Discogs`);

  for (const it of items) {
    // 2. Для «мастера» берём его основной релиз; у него и есть буклетные роли
    let releaseId = it.id;
    if (it.type === "master") {
      const master = await dg(`masters/${it.id}`);
      if (!master?.main_release) continue;
      releaseId = master.main_release;
    }
    const rel = await dg(`releases/${releaseId}`);
    if (!rel) continue;
    releasesRead++;
    const tl = (rel.tracklist || []).filter((t) => t.type_ === "track");
    const positions = tl.map((t) => t.position);

    for (const t of tl) {
      const ourId = ourTracks.get(`${owner}|${songKey(t.title)}`);
      if (!ourId) continue;
      matched.add(ourId);
      const people = [
        ...(t.extraartists || []).map((a) => ({ ...a, applies: true })),
        ...(t.artists || []).filter((a) => /feat/i.test(a.join || "")).map((a) => ({ ...a, role: "Featuring", applies: true })),
        ...(rel.extraartists || []).map((a) => ({ ...a, applies: trackFilter(a.tracks, positions)(t.position) })),
      ];
      for (const a of people) {
        if (!a.applies) continue;
        for (const raw of (a.role || "").split(",")) {
          const role = mapRole(raw.trim());
          if (!role) continue;
          const name = cleanName(a.name);
          const key = `${ourId}|${name}|${role}`;
          if (seen.has(key)) continue;
          seen.add(key);
          credits.push({ track: ourId, person: name, discogsId: a.id, role, rawRole: raw.trim(), source: rel.uri });
        }
      }
    }
  }
}

writeJson(raw("discogs.json"), { source: "Discogs (https://www.discogs.com), data via Discogs API", credits });
console.log(`Готово: прочитано ${releasesRead} релизов, найдено ${matched.size} наших треков, ${credits.length} ролей`);
