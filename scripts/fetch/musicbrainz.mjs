// Собирает официальные треки Charli XCX, SOPHIE и A. G. Cook и их участников из MusicBrainz.
// Запуск: node scripts/fetch/musicbrainz.mjs   → data/raw/musicbrainz.json
// MusicBrainz разрешает 1 запрос в секунду, поэтому скрипт работает пару минут.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { UA, CHARLI, SINGLES, file, raw, writeJson } from "../../config.mjs";


// Альбомы находим сами (см. ниже, «Какие альбомы берём»). Здесь — только исключения из правила:
// ремикс-альбом Brat обычно не взяли бы (вторичный тип Remix), но он часть эры Brat.
const ALWAYS = {
  "1eb5ec6f-8f49-466b-a855-4906be6e565a": ["Brat and it’s completely different but also still brat", "Charli xcx"],
  // PRODUCT в MusicBrainz — «Compilation» (собраны синглы), но это первый альбом SOPHIE
  "787dc5d8-8a38-4a1c-b9f1-9edf7bcd653d": ["PRODUCT", "SOPHIE"],
};
// Чьи альбомы. Сольные альбомы A. G. Cook не берём: он и так виден через треки Charli и SOPHIE,
// а его собственные альбомы добавляли в граф людей, не связанных с Charli.
const ALBUM_ARTISTS = { [CHARLI]: "Charli xcx", "774b02d7-5056-4b0f-9d69-a82b6ae27cde": "SOPHIE" };
// Вторичные типы MusicBrainz, которые НЕ считаем альбомом артиста: концерты, сборники, DJ-миксы, демо, ремиксы
const SKIP_TYPES = new Set(["Live", "Compilation", "DJ-mix", "Demo", "Remix", "Interview", "Spokenword"]);

// Какие типы связей MusicBrainz считаем ролями и как их называем
const ROLES = {
  producer: "producer",
  "vocal producer": "producer",
  "co-producer": "producer",
  "additional producer": "producer",
  programming: "producer",
  remixer: "remixer",
  composer: "writer",
  lyricist: "writer",
  writer: "writer",
  mix: "mixing",
  "mix-DJ": "mixing",
  mastering: "mastering",
  engineer: "engineer",
  recording: "engineer",
  "audio engineer": "engineer",
  vocal: "vocals",
  instrument: null, // музыкантов пока не берём, чтобы граф не разрастался
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Ответы кэшируются в скрытой папке .cache (Obsidian её не видит): повторный запуск почти мгновенный.
// Чтобы скачать заново (например, вышел новый альбом), удалить .cache/musicbrainz.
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
    await sleep(2000 * (attempt + 1)); // сервер занят → ждём и пробуем снова
  }
  throw new Error(`MusicBrainz не ответил: ${path}`);
}

const people = new Map(); // id → { id, name }
const BRAT_REMIXES = "1eb5ec6f-8f49-466b-a855-4906be6e565a"; // «Brat and it’s completely different but also still brat»
const tracks = new Map(); // id → { id, title, album, year }
const credits = []; // { track, person, role }
const seen = new Set();

function addPerson(a) {
  // type: "Person" или "Group" — пригодится, чтобы группы размечать как MusicGroup
  if (!people.has(a.id)) people.set(a.id, { id: a.id, name: a.name, type: a.type || null });
}
function addCredit(track, person, role) {
  const key = `${track}|${person}|${role}`;
  if (seen.has(key)) return;
  seen.add(key);
  credits.push({ track, person, role });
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

// ---------- Какие альбомы берём ----------
// Все группы релизов типа Album у Charli и SOPHIE: обычные альбомы, микстейпы («14», «Pop 2»),
// саундтреки («Wuthering Heights», «BOTTOMS»). Без концертов, сборников, DJ-миксов, демо и ремиксов.
// Альбом без официального релиза (например, так и не вышедший «XCX World») отсеивается ниже: status=official.
// EP тоже берём («Vroom Vroom»).
const ALBUMS = { ...ALWAYS }, dates = {};
const ownerId = Object.fromEntries(Object.entries(ALBUM_ARTISTS).map(([id, name]) => [name, id]));
for (const [artistId, owner] of Object.entries(ALBUM_ARTISTS)) {
  const page = await mb(`release-group?artist=${artistId}&type=album|ep&inc=artist-credits&fmt=json&limit=100`);
  for (const g of page["release-groups"]) {
    dates[g.id] = g["first-release-date"] || "";
    // MusicBrainz also lists releases where the artist is only a guest («Released At Last» is Big Freedia's EP with SOPHIE)
    if (g["artist-credit"]?.[0]?.artist?.id !== artistId && !ALWAYS[g.id]) continue;
    if ((g["secondary-types"] || []).some((t) => SKIP_TYPES.has(t))) continue;
    if (!dates[g.id] || dates[g.id] > new Date().toISOString().slice(0, 10)) continue; // ещё не вышел
    ALBUMS[g.id] ??= [g.title, owner];
  }
}
// По дате выхода: трек, который есть на нескольких альбомах, относим к самому раннему.
// Иначе «Von dutch» из ремикс-альбома Brat записался бы туда, а не в BRAT, и считался бы ремиксом.
const albumOrder = Object.entries(ALBUMS).sort(([a], [b]) => (dates[a] || "9").localeCompare(dates[b] || "9"));
console.log(`Альбомов и EP: ${albumOrder.length}`);

for (const [rgId, [albumTitle, owner]] of albumOrder) {
  // Берём официальный релиз с наибольшим числом треков (при равенстве — самый ранний)
  const rg = await mb(`release?release-group=${rgId}&status=official&inc=media&fmt=json&limit=100`);
  const size = (r) => (r.media || []).reduce((n, m) => n + (m["track-count"] || 0), 0);
  const release = [...rg.releases].sort((a, b) => size(b) - size(a) || (a.date || "9").localeCompare(b.date || "9"))[0];
  if (!release) { console.log(`${albumTitle}: нет официального релиза — пропускаем`); continue; }

  const inc = "recordings+artist-credits+recording-level-rels+work-level-rels+artist-rels+work-rels";
  const full = await mb(`release/${release.id}?inc=${inc}&fmt=json`);
  // Год — по самому раннему изданию альбома, а не по выбранному (переиздание могло выйти позже)
  // Самая ранняя дата; если это только месяц («2013-04»), а другой релиз называет и день, берём день
  const days = rg.releases.map((r) => r.date).filter(Boolean).sort();
  const date = days.find((x) => x.length === 10 && x.startsWith(days[0])) || days[0] || "";
  const year = date.slice(0, 4);
  console.log(`${albumTitle}: ${full.media.reduce((n, m) => n + m.tracks.length, 0)} треков`);

  let position = 0; // номер песни на альбоме, сквозной по всем дискам
  for (const medium of full.media) {
    for (const t of medium.tracks) {
      const rec = t.recording;
      position++;
      // Та же запись уже была на другом альбоме («Cloud Aura»: Super Ultra, потом True Romance) — отмечаем и второй.
      // Второй диск ремикс-альбома Brat — это просто весь BRAT ещё раз, его не считаем
      const known = tracks.get(rec.id);
      if (known && rgId !== BRAT_REMIXES && known.album !== albumTitle && !known.alsoOn?.some((x) => x.album === albumTitle))
        (known.alsoOn ??= []).push({ album: albumTitle, position });
      if (tracks.has(rec.id) || /^\[[^\]]*\]$/.test(rec.title)) continue; // «[unknown]» и т. п. — не песни
      const track = { id: rec.id, title: rec.title, album: albumTitle, owner, year, date };
      if (rgId === BRAT_REMIXES) {
        const [, ...guests] = rec["artist-credit"] || [];
        // На этом альбоме гости входят в название: «360 featuring robyn & yung lean».
        // MusicBrainz хранит их отдельно от названия, поэтому собираем обратно
        if (guests.length) track.title += rec["artist-credit"].map((ac, i) => (i ? ac.name : "") + (ac.joinphrase || "")).join("");
        // На втором диске — обычные песни. Те, что ещё не встретились на BRAT («Hello goodbye», «Guess»,
        // «Spring breakers»), вышли на его делюкс-издании через три дня после альбома
        else Object.assign(track, { album: "BRAT", date: "2024-06-10" });
      }
      tracks.set(rec.id, track);

      // Исполнители: первый — основной, остальные — featuring
      (rec["artist-credit"] || []).forEach((ac, i) => {
        addPerson(ac.artist);
        addCredit(rec.id, ac.artist.id, i === 0 ? "performer" : "featuring");
      });
      // Продюсеры, звукорежиссёры — связи записи
      addRels(rec.id, rec.relations);
      // Авторы — связи произведения (work), которое записано на этом треке
      for (const rel of rec.relations || []) {
        if (rel["target-type"] === "work" && rel.work) addRels(rec.id, rel.work.relations);
      }
      // Артист альбома не указан на треке (саундтрек BOTTOMS: на треках только Leo Birenberg,
      // Charli — в артистах всего релиза) → берём его из артистов релиза как исполнителя
      const me = ownerId[owner];
      const onRelease = (full["artist-credit"] || []).find((ac) => ac.artist.id === me);
      if (onRelease && !credits.some((c) => c.track === rec.id && c.person === me)) {
        addPerson(onRelease.artist);
        addCredit(rec.id, me, "performer");
      }
    }
  }
}

// ---------- Синглы ----------
// На синглах есть треки, которых нет в альбомах (например, After the Afterparty, Girls Night Out).
// Берём только новые песни: если такая песня уже есть в альбоме, или это ремикс/инструментал — пропускаем.
const SINGLES_OF = { [CHARLI]: "Charli xcx" };
const songKey = (title) => title.toLowerCase()
  .replace(/\s*[\(\[](feat|ft|with)\.?[^\)\]]*[\)\]]/g, "")
  .replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const VARIANT = /remix|instrumental|a ?cappella|acapella|\bedit\b|version|\blive\b|demo|sped up|slowed|mixed/i;

for (const [artistId, owner] of Object.entries(SINGLES_OF)) {
  const have = new Set([...tracks.values()].filter((t) => t.owner === owner).map((t) => songKey(t.title)));
  const groups = [];
  for (let offset = 0; ; offset += 100) {
    const page = await mb(`release-group?artist=${artistId}&type=single&fmt=json&limit=100&offset=${offset}`);
    groups.push(...page["release-groups"]);
    if (groups.length >= page["release-group-count"] || !page["release-groups"].length) break;
  }
  const plain = groups.filter((g) => !(g["secondary-types"] || []).length);
  let added = 0;
  for (const g of plain) {
    const rs = await mb(`release?release-group=${g.id}&status=official&fmt=json&limit=100`);
    const release = [...rs.releases].sort((a, b) => (a.date || "9").localeCompare(b.date || "9"))[0];
    if (!release) continue;
    const inc = "recordings+artist-credits+recording-level-rels+work-level-rels+artist-rels+work-rels";
    const full = await mb(`release/${release.id}?inc=${inc}&fmt=json`);
    const date = release.date || g["first-release-date"] || "";
    const year = date.slice(0, 4);
    for (const medium of full.media) {
      for (const t of medium.tracks) {
        const rec = t.recording;
        const key = songKey(rec.title);
        if (tracks.has(rec.id) || have.has(key) || VARIANT.test(rec.title)) continue;
        have.add(key);
        tracks.set(rec.id, { id: rec.id, title: rec.title, album: SINGLES, owner, year, date });
        added++;
        (rec["artist-credit"] || []).forEach((ac, i) => {
          addPerson(ac.artist);
          addCredit(rec.id, ac.artist.id, i === 0 ? "performer" : "featuring");
        });
        addRels(rec.id, rec.relations);
        for (const rel of rec.relations || []) {
          if (rel["target-type"] === "work" && rel.work) addRels(rec.id, rel.work.relations);
        }
      }
    }
  }
  console.log(`Синглы ${owner}: ${plain.length} синглов, новых песен ${added}`);
}

const data = {
  source: "MusicBrainz (https://musicbrainz.org), CC0",
  center: CHARLI,
  people: [...people.values()],
  tracks: [...tracks.values()],
  credits,
};
writeJson(raw("musicbrainz.json"), data);
console.log(`Готово: ${data.tracks.length} треков, ${data.people.length} людей, ${credits.length} связей`);
