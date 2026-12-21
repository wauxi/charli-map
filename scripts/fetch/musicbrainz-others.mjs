// Песни, которых нет в альбомах и синглах Charli и SOPHIE, но где они участвовали:
// написали песню другому артисту (Charli → «Bel Air», SOPHIE → «Bitch I'm Madonna»),
// спели featuring, спродюсировали, сделали ремикс.
// Откуда: связи самого артиста в MusicBrainz (artist → recording и artist → work).
// Запуск: node scripts/fetch/musicbrainz-others.mjs   (после musicbrainz.mjs) → data/raw/musicbrainz-others.json
// Около 600 запросов по 1 в секунду — примерно 10–15 минут.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { UA, SINGLES, OTHERS, UNRELEASED, file, raw, readJson, writeJson } from "../../config.mjs";

// здесь только Charli и SOPHIE: сольные работы A. G. Cook в проект не входят
const CORE = {
  "260b6184-8828-48eb-945c-bc4cb6fc34ca": "Charli xcx",
  "774b02d7-5056-4b0f-9d69-a82b6ae27cde": "SOPHIE",
};
// Роли — те же, что в fetch.mjs
const ROLES = {
  producer: "producer", "vocal producer": "producer", "co-producer": "producer",
  "additional producer": "producer", programming: "producer",
  remixer: "remixer", composer: "writer", lyricist: "writer", writer: "writer",
  mix: "mixing", "mix-DJ": "mixing", engineer: "engineer", recording: "engineer",
  "audio engineer": "engineer", vocal: "vocals",
};
const WRITING = new Set(["writer", "composer", "lyricist"]);
// Версии одной песни (ремиксы, лайвы, инструменталы) не нужны — берём саму песню
const VARIANT = /remix|instrumental|a ?cappella|acapella|\bedit\b|version|\blive\b|demo|sped up|slowed|mixed|\bmix\)/i;
const songKey = (title) => title.toLowerCase()
  .replace(/\s*[\(\[](feat|ft|with)\.?[^\)\]]*[\)\]]/g, "")
  .replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Кэш ответов в скрытой папке .cache (Obsidian её не видит): повторный запуск не ждёт по часу
const CACHE = file(".cache/musicbrainz/");
mkdirSync(CACHE, { recursive: true });
async function mb(path) {
  const cached = new URL(path.replace(/[^a-zA-Z0-9-]+/g, "_") + ".json", CACHE);
  if (existsSync(cached)) return JSON.parse(readFileSync(cached, "utf8"));
  const data = await mbFetch(path);
  writeFileSync(cached, JSON.stringify(data));
  return data;
}
async function mbFetch(path) {
  for (let attempt = 0; attempt < 8; attempt++) {
    await sleep(1100);
    const res = await fetch(`https://musicbrainz.org/ws/2/${path}`,
      { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(15000) }).catch(() => null);
    if (res?.ok) return res.json();
    await sleep(2000 * (attempt + 1));
  }
  throw new Error(`MusicBrainz не ответил: ${path}`);
}

// Что уже собрано в data.json — это не повторяем
const base = readJson(raw("musicbrainz.json"));
const haveRec = new Set(base.tracks.map((t) => t.id));
const haveSong = new Set(base.tracks.map((t) => `${t.owner}|${songKey(t.title)}`));

const people = new Map(), tracks = new Map(), credits = [], seen = new Set();
const doneWorks = new Set();
const skipped = []; // произведения без подходящей записи — для проверки глазами
const addPerson = (a) => { if (!people.has(a.id)) people.set(a.id, { id: a.id, name: a.name, type: a.type || null }); };
function addCredit(track, person, role) {
  const k = `${track}|${person}|${role}`;
  if (!seen.has(k)) { seen.add(k); credits.push({ track, person, role }); }
}
function addRels(trackId, rels = []) {
  for (const rel of rels) {
    if (rel["target-type"] !== "artist" || !rel.artist) continue;
    const role = ROLES[rel.type];
    if (!role) continue;
    addPerson(rel.artist);
    addCredit(trackId, rel.artist.id, role);
  }
}

// Берём одну запись целиком: исполнители, роли записи, авторы произведения
async function takeRecording(recId, why) {
  if (haveRec.has(recId) || tracks.has(recId)) return false;
  const rec = await mb(`recording/${recId}?inc=artist-credits+releases+artist-rels+work-rels+work-level-rels&fmt=json`);
  const ac = rec["artist-credit"] || [];
  const owner = ac[0]?.artist?.name || "?";
  const works = (rec.relations || []).filter((r) => r["target-type"] === "work" && r.work).map((r) => r.work);
  // та же песня уже есть (другая запись того же произведения или песня Charli/SOPHIE из альбома)
  if (works.some((w) => doneWorks.has(w.id)) || haveSong.has(`${owner}|${songKey(rec.title)}`)) return false;
  for (const w of works) doneWorks.add(w.id);
  haveSong.add(`${owner}|${songKey(rec.title)}`);

  const hasOfficial = (rec.releases || []).some((r) => r.status === "Official");
  const isCore = Object.values(CORE).includes(owner);
  tracks.set(rec.id, {
    id: rec.id, title: rec.title, owner,
    album: hasOfficial ? (isCore ? SINGLES : OTHERS) : UNRELEASED,
    status: hasOfficial ? "released" : "unreleased",
    year: (rec["first-release-date"] || "").slice(0, 4),
    date: rec["first-release-date"] || "",
    why, // как нашли: «Charli xcx: writer» и т. п.
  });
  ac.forEach((c, i) => { addPerson(c.artist); addCredit(rec.id, c.artist.id, i === 0 ? "performer" : "featuring"); });
  addRels(rec.id, rec.relations);
  for (const w of works) addRels(rec.id, w.relations);
  return true;
}

for (const [artistId, name] of Object.entries(CORE)) {
  const a = await mb(`artist/${artistId}?inc=recording-rels+work-rels&fmt=json`);
  const recRels = a.relations.filter((r) => r["target-type"] === "recording" && ROLES[r.type]);
  const workRels = a.relations.filter((r) => r["target-type"] === "work" && WRITING.has(r.type));
  console.log(`${name}: связей с записями ${recRels.length}, с произведениями ${workRels.length}`);

  let added = 0;
  // 1. Записи, где артист — вокал, продюсер, ремиксер… (ремиксы берём только если он сам ремиксер)
  for (const r of recRels) {
    if (VARIANT.test(r.recording.title) && r.type !== "remixer") continue;
    if (await takeRecording(r.recording.id, `${name}: ${r.type}`)) added++;
  }
  // 2. Произведения, которые артист написал → одна «основная» запись каждого
  for (const r of workRels) {
    if (doneWorks.has(r.work.id)) continue;
    // Все записи этого произведения сразу с датой первого выхода, релизами и исполнителем
    // Only «artist-credits»: MusicBrainz rejects «releases» in this list (error 400), so official status is unknown
    // here and the earliest recording with the song's own title counts as the original
    const w = await mb(`recording?work=${r.work.id}&inc=artist-credits&limit=100&fmt=json`);
    const all = w.recordings || [];
    if (all.some((x) => haveRec.has(x.id))) { doneWorks.add(r.work.id); continue; } // уже есть в альбомах
    // Оригинал = запись с тем же названием, что у произведения (не попурри вроде «ACA TOP 10: Hits of 2019»
    // и не «Fragments / Tonight»), не ремикс и не лайв; предпочитаем запись с официальным релизом и вышедшую раньше всех
    const isOfficial = (x) => (x.releases || []).some((rel) => rel.status === "Official");
    const recs = all.filter((x) => songKey(x.title) === songKey(r.work.title) && !VARIANT.test(x.title) && !x.video)
      .sort((x, y) => (isOfficial(y) - isOfficial(x)) || (x["first-release-date"] || "9999").localeCompare(y["first-release-date"] || "9999"));
    if (!recs.length) { doneWorks.add(r.work.id); skipped.push(`${r.work.title} (no recording with the same title)`); continue; }
    // отмечаем произведение после takeRecording: она сама пропускает уже отмеченные
    // The list above has no releases, so look at the candidates one by one (the same lookup takeRecording makes,
    // so it is cached) and take the earliest one with an official release: «Bitch I'm Madonna» first came out as a promo
    let pick = recs[0].id;
    for (const x of recs.slice(0, 6)) {
      const full = await mb(`recording/${x.id}?inc=artist-credits+releases+artist-rels+work-rels+work-level-rels&fmt=json`);
      if ((full.releases || []).some((rel) => rel.status === "Official")) { pick = x.id; break; }
    }
    if (await takeRecording(pick, `${name}: ${r.type}`)) added++;
    doneWorks.add(r.work.id);
  }
  console.log(`  новых песен: ${added}`);
  if (skipped.length) console.log(`  пропущено произведений: ${skipped.length}: ${skipped.slice(0, 15).join("; ")}`);
}

const data = {
  source: "MusicBrainz (https://musicbrainz.org), CC0 — связи артистов с чужими записями и произведениями",
  people: [...people.values()],
  tracks: [...tracks.values()],
  credits,
};
writeJson(raw("musicbrainz-others.json"), data);
console.log(`Готово: ${data.tracks.length} песен, ${data.people.length} людей, ${credits.length} связей → data/raw/musicbrainz-others.json`);
