// Four remix singles of Charli xcx that musicbrainz.mjs skips (it drops release groups with a secondary type "Remix").
// Picked by hand: each brings a collaborator who is not in the map yet. Run: node scripts/fetch/musicbrainz-remixes.mjs
// → data/raw/musicbrainz-remixes.json (same shape as musicbrainz-others.json). About 10 requests, 1 per second.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { UA, SINGLES, OTHERS, file, raw, writeJson, CHARLI } from "../../config.mjs";

const WANTED = [
  "Beg for You (A. G. Cook remix)",
  "ringtone (remix)",
  "Click (No Boys remix)",
  "Spinning (A. G. Cook Remixes)",
];
// Came along on the same release but brings nobody new to the map
const SKIP = new Set(["Beg for You (Pocket remix)"]);
const ROLES = {
  producer: "producer", "vocal producer": "producer", "co-producer": "producer",
  "additional producer": "producer", programming: "producer",
  remixer: "remixer", composer: "writer", lyricist: "writer", writer: "writer",
  mix: "mixing", "mix-DJ": "mixing", engineer: "engineer", recording: "engineer",
  "audio engineer": "engineer", vocal: "vocals",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CACHE = file(".cache/musicbrainz/");
mkdirSync(CACHE, { recursive: true });
async function mb(path) {
  const cached = new URL(path.replace(/[^a-zA-Z0-9-]+/g, "_") + ".json", CACHE);
  if (existsSync(cached)) return JSON.parse(readFileSync(cached, "utf8"));
  for (let attempt = 0; attempt < 8; attempt++) {
    await sleep(1100);
    const res = await fetch(`https://musicbrainz.org/ws/2/${path}`,
      { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (res?.ok) { const data = await res.json(); writeFileSync(cached, JSON.stringify(data)); return data; }
    await sleep(2000 * (attempt + 1));
  }
  throw new Error(`MusicBrainz did not answer: ${path}`);
}

const people = new Map(), tracks = new Map(), credits = [], seen = new Set();
const addPerson = (a) => { if (!people.has(a.id)) people.set(a.id, { id: a.id, name: a.name, type: a.type || null }); };
function addCredit(track, person, role) {
  const k = `${track}|${person}|${role}`;
  if (!seen.has(k)) { seen.add(k); credits.push({ track, person, role }); }
}
function addRels(trackId, rels = []) {
  for (const rel of rels) {
    if (rel["target-type"] !== "artist" || !rel.artist || !ROLES[rel.type]) continue;
    addPerson(rel.artist);
    addCredit(trackId, rel.artist.id, ROLES[rel.type]);
  }
}

// 1. all singles of Charli (same request as musicbrainz.mjs, answered from the cache) → pick our four by title
const groups = [];
for (let offset = 0; ; offset += 100) {
  const page = await mb(`release-group?artist=${CHARLI}&type=single&fmt=json&limit=100&offset=${offset}`);
  groups.push(...page["release-groups"]);
  if (groups.length >= page["release-group-count"] || !page["release-groups"].length) break;
}

for (const title of WANTED) {
  const g = groups.find((x) => x.title === title);
  if (!g) { console.log(`not found among Charli's singles: ${title}`); continue; }
  const rs = await mb(`release?release-group=${g.id}&status=official&fmt=json&limit=100`);
  const release = [...rs.releases].sort((a, b) => (a.date || "9").localeCompare(b.date || "9"))[0];
  if (!release) { console.log(`no official release: ${title}`); continue; }
  const inc = "recordings+artist-credits+recording-level-rels+work-level-rels+artist-rels+work-rels";
  const full = await mb(`release/${release.id}?inc=${inc}&fmt=json`);
  const date = release.date || g["first-release-date"] || "";
  const year = date.slice(0, 4);
  let n = 0;
  for (const medium of full.media) for (const t of medium.tracks) {
    const rec = t.recording;
    // the release also holds the original song: it comes from the other sources, we take only the remixes
    if (tracks.has(rec.id) || SKIP.has(rec.title) || !/remix|\bmix\b/i.test(rec.title)) continue;
    n++;
    const owner = rec["artist-credit"]?.[0]?.artist?.name || "?";
    tracks.set(rec.id, { id: rec.id, title: rec.title, owner, album: owner === "Charli xcx" ? SINGLES : OTHERS, status: "released", year, date, why: `remix single “${title}”` });
    (rec["artist-credit"] || []).forEach((ac, i) => {
      addPerson(ac.artist);
      addCredit(rec.id, ac.artist.id, i === 0 ? "performer" : "featuring");
    });
    addRels(rec.id, rec.relations);
    for (const rel of rec.relations || []) if (rel["target-type"] === "work" && rel.work) addRels(rec.id, rel.work.relations);
  }
  console.log(`${title}: ${n} tracks`);
}

writeJson(raw("musicbrainz-remixes.json"), {
  source: "MusicBrainz (https://musicbrainz.org), CC0 — four remix singles chosen by hand",
  people: [...people.values()], tracks: [...tracks.values()], credits,
});
console.log(`Done: ${tracks.size} tracks, ${people.size} people, ${credits.length} credits → data/raw/musicbrainz-remixes.json`);
