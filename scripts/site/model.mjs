// Данные для сайта: загружает data/graph-data.json и готовит всё, что нужно страницам:
// адреса (URI), словари ролей и статусов, связи «кто с кем», путь до Charli, источники ролей.
import { BASE, VOCAB, SINGLES, OTHERS, file, exists, readJson, writeJson } from "../../config.mjs";

export const data = readJson(file("data/graph-data.json"));
// Склеенные имена; без тех, кого потом убрали из проекта целиком
export const mergedPeople = (exists(file("data/merged-people.json")) ? readJson(file("data/merged-people.json")) : [])
  .filter((m) => data.people.some((p) => p.id === m.id));
export const CHARLI = data.center;

// ---------- адреса (URI) ----------
const slugify = (s) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
// Имя без латинских букв (корейское, японское) — адрес из короткого кода id: person/p-3f9a2c1e
const code = (id) => { let h = 2166136261; for (const ch of id) h = Math.imul(h ^ ch.codePointAt(0), 16777619); return (h >>> 0).toString(16).padStart(8, "0"); };
// Реестр выданных адресов (data/ids.json): раз выданный адрес за сущностью закрепляется навсегда.
// Иначе после склейки дубля или переименования у соседей сдвинулся бы суффикс «-2», и старые IRI
// стали бы указывать на другого человека. Адреса склеенных записей тоже остаются занятыми.
const REGISTRY = file("data/ids.json");
const registry = exists(REGISTRY) ? readJson(REGISTRY) : {};
function makeSlugs(kind, items, nameOf) {
  const known = (registry[kind] ??= {});
  const used = new Set(Object.values(known)), out = new Map();
  for (const it of items) {
    let slug = known[it.id];
    if (!slug) {
      const s = slugify(nameOf(it)) || `${kind[0]}-${code(it.id)}`;
      slug = s;
      for (let n = 2; used.has(slug); n++) slug = `${s}-${n}`;
      known[it.id] = slug; used.add(slug);
    }
    out.set(it.id, slug);
  }
  return out;
}
export const inRealAlbum = (t) => t.status === "released" && t.album !== SINGLES && t.album !== OTHERS;
// Песня может быть на двух альбомах («Cloud Aura»: Super Ultra и True Romance) → alsoOn
export const albumsOf = (t) => (inRealAlbum(t) ? [t.album, ...(t.alsoOn || []).map((x) => x.album)] : []);
// Год альбома — год самой ранней его песни: бонусы переизданий («OOH» на PRODUCT) выходят позже
export const albums = [...data.tracks.filter(inRealAlbum).reduce((m, t) => {
  const al = m.get(t.album);
  if (!al) m.set(t.album, { name: t.album, owner: t.owner, year: t.year });
  else if (t.year && t.year < al.year) al.year = t.year;
  return m;
}, new Map()).values()];
// Эры неизданных треков (Charli XCX Wiki): Brat, Crash…
export const eras = [...new Set(data.tracks.filter((t) => t.status !== "released" && t.era).map((t) => t.era))];

const personSlug = makeSlugs("person", data.people, (p) => p.name);
const trackSlug = makeSlugs("track", data.tracks, (t) => t.title);
const albumSlug = makeSlugs("album", albums.map((a) => ({ id: a.name })), (a) => a.id);
const eraSlug = makeSlugs("era", eras.map((e) => ({ id: e })), (e) => e.id);
writeJson(REGISTRY, registry);

export const uri = {
  person: (id) => `${BASE}person/${personSlug.get(id)}`,
  track: (id) => `${BASE}track/${trackSlug.get(id)}`,
  album: (name) => `${BASE}album/${albumSlug.get(name)}`,
  era: (name) => `${BASE}era/${eraSlug.get(name)}`,
  page: (name) => `${BASE}${name}`,          // people, tracks, sparql…
  term: (local) => `${VOCAB}${local}`,         // термин словаря mc:
};
// Путь к HTML-файлу страницы внутри docs/ (для записи файлов и относительных ссылок)
export const pathOf = (u) => (u === BASE ? "index" : u.slice(BASE.length)) + ".html";

// ---------- роли и статусы ----------
// prop — свойство записи (schema.org, где есть подходящее, иначе наше mc:), cls — класс узла Credit
export const ROLES = {
  performer: { label: "performer", prop: "byArtist", cls: "mc:PerformerCredit" },
  featuring: { label: "featuring", prop: "mc:featuredArtist", cls: "mc:FeaturingCredit" },
  producer: { label: "producer", prop: "producer", cls: "mc:ProducerCredit" },
  writer: { label: "writer", prop: null, cls: "mc:WriterCredit" }, // → composer у MusicComposition
  remixer: { label: "remixer", prop: "mc:remixer", cls: "mc:RemixerCredit" },
  mixing: { label: "mixing", prop: null, cls: "mc:MixingCredit" },      // только узел Credit
  engineer: { label: "recording engineer", prop: null, cls: "mc:RecordingEngineerCredit" },
  vocals: { label: "vocals", prop: null, cls: "mc:VocalCredit" },
};
export const STATUS = {
  released: { label: "released", types: ["MusicRecording"] },
  leaked: { label: "unreleased · leaked", types: ["MusicRecording", "mc:UnreleasedRecording", "mc:LeakedRecording"] },
  unleaked: { label: "unreleased · not leaked", types: ["MusicRecording", "mc:UnreleasedRecording", "mc:UnleakedRecording"] },
  unreleased: { label: "unreleased · leak status to check", types: ["MusicRecording", "mc:UnreleasedRecording"] },
};

// ---------- индексы ----------
export const people = new Map(data.people.map((p) => [p.id, p]));
export const tracks = new Map(data.tracks.map((t) => [t.id, t]));
export const creditsByTrack = new Map(), creditsByPerson = new Map();
for (const c of data.credits) {
  if (!creditsByTrack.has(c.track)) creditsByTrack.set(c.track, []);
  creditsByTrack.get(c.track).push(c);
  if (!creditsByPerson.has(c.person)) creditsByPerson.set(c.person, []);
  creditsByPerson.get(c.person).push(c);
}
export const isMb = (id) => !id.includes(":"); // MusicBrainz IDs have no colon
export const mbTrackId = (t) => t.mbId || (isMb(t.id) ? t.id : null);
export const isGroup = (p) => !!p.group; // resolved in build-data.mjs: MusicBrainz, Wikidata, or manual list
export const remixesOf = (id) => data.tracks.filter((x) => x.basedOn === id);

// ---------- sources ----------
// Source name and link behind credit.source / alsoFrom
export const wikiName = (url = "") => url.includes("msmsmsm.fandom.com") ? "SOPHIE Wiki" : url.includes("musicbrainz.org") ? "MusicBrainz"
  : !url || url.includes("charlixcx.fandom.com") ? "Charli XCX Wiki" : "Article";
export const SOURCE_KINDS = ["MusicBrainz", "Discogs", "Charli XCX Wiki", "SOPHIE Wiki", "Article", "Manual"];
export function sourceOf(src, t) {
  if (src === "musicbrainz") {
    const mid = mbTrackId(t);
    return { kind: "MusicBrainz", url: mid ? `https://musicbrainz.org/recording/${mid}` : null };
  }
  if (src === "manual") return { kind: "Manual", url: null };
  const url = src === "fandom" ? t.source : src;
  if (/discogs\.com/.test(url)) return { kind: "Discogs", url };
  return { kind: wikiName(url), url };
}
export const sourcesOf = (c) => {
  const t = tracks.get(c.track);
  return [c.source, ...(c.alsoFrom || [])].map((s) => sourceOf(s, t));
};

// ---------- связи между людьми ----------
// С кем человек работал: есть хотя бы один общий трек; число = общих треков
export function collaborators(id) {
  const count = new Map();
  for (const tid of new Set((creditsByPerson.get(id) || []).map((c) => c.track)))
    for (const pid of new Set((creditsByTrack.get(tid) || []).map((c) => c.person)))
      if (pid !== id) count.set(pid, (count.get(pid) || 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1]);
}
// Кратчайший путь от каждого человека до Charli (поиск в ширину по общим трекам)
const parent = new Map([[CHARLI, null]]);
{
  const queue = [CHARLI];
  while (queue.length) {
    const cur = queue.shift();
    for (const tid of new Set((creditsByPerson.get(cur) || []).map((c) => c.track)))
      for (const c of creditsByTrack.get(tid) || [])
        if (!parent.has(c.person)) { parent.set(c.person, { from: cur, track: tid }); queue.push(c.person); }
  }
}
export function pathToCharli(id) {
  if (!parent.has(id) || id === CHARLI) return null;
  const steps = [];
  for (let cur = id; parent.get(cur); cur = parent.get(cur).from) steps.push({ person: cur, ...parent.get(cur) });
  return steps; // [{person, from, track}], последний шаг ведёт к Charli
}
export const onlyViaUnreleased = (id) => {
  const ts = (creditsByPerson.get(id) || []).map((c) => tracks.get(c.track));
  return ts.length > 0 && ts.every((t) => t.status !== "released");
};
